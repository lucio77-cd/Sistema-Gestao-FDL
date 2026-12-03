import { db } from "./firebase-config.js";
import { protegerPagina } from "./auth-guard.js";
import { iniciarNavegacao } from "./nav.js";
import { mostrarToast } from "./toast.js";
import {
  collection, query, where, getDocs, doc, runTransaction, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

iniciarNavegacao();

let estabelecimentoAtual = null;
let produtos = [];
let saldos = {};
const lista = document.getElementById("lista-produtos-estoque");
const busca = document.getElementById("campo-busca-estoque");

function numero(valor) {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
}
function esc(valor) {
  return String(valor ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function nomeProduto(p) {
  return [p.marca,p.nome,p.variante,p.embalagem,p.volume].filter(Boolean).join(" · ") || "Produto sem nome";
}
function normalizar(valor) {
  return String(valor ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt-BR").trim();
}

protegerPagina(async ({estabelecimento}) => {
  estabelecimentoAtual = estabelecimento;
  document.getElementById("nome-estabelecimento").textContent = estabelecimento.nome;
  await carregarEstoque();
});
busca.addEventListener("input", renderizarProdutos);

async function carregarEstoque() {
  lista.innerHTML = '<p class="mensagem-vazio">Carregando produtos…</p>';
  try {
    const [produtosSnap, estoqueSnap] = await Promise.all([
      getDocs(query(collection(db,"produtos"),where("estabelecimentoId","==",estabelecimentoAtual.id))),
      getDocs(query(collection(db,"estoque"),where("estabelecimentoId","==",estabelecimentoAtual.id)))
    ]);
    produtos = produtosSnap.docs.map(d=>({id:d.id,...d.data()}))
      .filter(p=>p.ativo!==false)
      .sort((a,b)=>nomeProduto(a).localeCompare(nomeProduto(b),"pt-BR",{sensitivity:"base"}));
    saldos = {};
    estoqueSnap.docs.forEach(d=>{
      const item=d.data();
      saldos[item.produtoId||d.id]={geladeira:numero(item.geladeira),seco:numero(item.seco)};
    });
    atualizarTotais();
    renderizarProdutos();
  } catch(erro) {
    console.error("Falha ao carregar estoque:",erro);
    lista.innerHTML='<p class="mensagem-vazio">Não foi possível carregar os produtos e saldos. Confira as permissões de leitura de produtos e estoque no Firestore.</p>';
    mostrarToast("Falha ao carregar o estoque.","erro");
  }
}

function atualizarTotais() {
  let geladeira=0,seco=0,comSaldo=0;
  produtos.forEach(p=>{
    const s=saldos[p.id]||{geladeira:0,seco:0};
    geladeira+=numero(s.geladeira);
    seco+=numero(s.seco);
    if(numero(s.geladeira)+numero(s.seco)>0) comSaldo++;
  });
  document.getElementById("total-geladeira").textContent=geladeira.toLocaleString("pt-BR");
  document.getElementById("total-seco").textContent=seco.toLocaleString("pt-BR");
  document.getElementById("total-geral").textContent=(geladeira+seco).toLocaleString("pt-BR");
  document.getElementById("contador-produtos").textContent=produtos.length+" produtos · "+comSaldo+" com saldo";
}

function renderizarProdutos() {
  const termo=normalizar(busca.value);
  const encontrados=produtos.filter(p=>!termo||normalizar([p.nome,p.marca,p.categoria,p.variante,p.embalagem,p.volume,p.codigoBarras].join(" ")).includes(termo));
  if(!encontrados.length) {
    lista.innerHTML='<p class="mensagem-vazio">Nenhum produto corresponde à busca.</p>';
    return;
  }
  lista.innerHTML=encontrados.map(p=>{
    const saldo=saldos[p.id]||{geladeira:0,seco:0};
    return '<article class="estoque-produto-linha" data-produto="'+esc(p.id)+'">'+
      '<div class="estoque-produto-nome"><strong>'+esc(nomeProduto(p))+'</strong><small>'+esc(p.categoria||"Sem categoria")+'</small><div class="estoque-status-salvo" id="status-'+esc(p.id)+'">Saldo atual: '+numero(saldo.geladeira)+' na geladeira · '+numero(saldo.seco)+' na parte seca</div></div>'+
      '<div class="estoque-campo"><label for="gel-'+esc(p.id)+'">Geladeira</label><input id="gel-'+esc(p.id)+'" type="number" min="0" step="1" inputmode="numeric" value="'+numero(saldo.geladeira)+'"></div>'+
      '<div class="estoque-campo"><label for="seco-'+esc(p.id)+'">Parte seca</label><input id="seco-'+esc(p.id)+'" type="number" min="0" step="1" inputmode="numeric" value="'+numero(saldo.seco)+'"></div>'+
      '<button type="button" class="btn btn-salvar-produto" data-id="'+esc(p.id)+'">Salvar produto</button>'+
      '</article>';
  }).join("");
  lista.querySelectorAll(".btn-salvar-produto").forEach(btn=>btn.addEventListener("click",()=>salvarProduto(btn.dataset.id,btn)));
}

async function salvarProduto(produtoId,botao) {
  const produto=produtos.find(p=>p.id===produtoId);
  const gelInput=document.getElementById("gel-"+produtoId);
  const secoInput=document.getElementById("seco-"+produtoId);
  const geladeira=Number(gelInput?.value);
  const seco=Number(secoInput?.value);
  if(!produto||!Number.isInteger(geladeira)||geladeira<0||!Number.isInteger(seco)||seco<0) {
    mostrarToast("Informe quantidades inteiras iguais ou maiores que zero nos dois locais.","erro");
    return;
  }
  const antigo=saldos[produtoId]||{geladeira:0,seco:0};
  const momento=Timestamp.now();
  botao.disabled=true;
  botao.textContent="Salvando…";
  try {
    await runTransaction(db,async tx=>{
      const ref=doc(db,"estoque",produtoId);
      const snap=await tx.get(ref);
      const atual=snap.exists()?snap.data():{};
      const novoGeladeira=geladeira;
      const novoSeco=seco;
      tx.set(ref,{
        estabelecimentoId:estabelecimentoAtual.id,
        produtoId,
        produtoNome:nomeProduto(produto),
        geladeira:novoGeladeira,
        seco:novoSeco,
        atualizadoEm:serverTimestamp(),
        ultimaContagemEm:momento
      },{merge:true});
      const movimentoRef=doc(collection(db,"movimentosEstoque"));
      tx.set(movimentoRef,{
        estabelecimentoId:estabelecimentoAtual.id,
        produtoId,
        produtoNome:nomeProduto(produto),
        local:"geral",
        tipo:"contagem",
        quantidade:novoGeladeira+novoSeco,
        delta:(novoGeladeira-numero(atual.geladeira))+(novoSeco-numero(atual.seco)),
        origem:"estoque-produto",
        geladeira:novoGeladeira,
        seco:novoSeco,
        quantidadeContada:novoGeladeira+novoSeco,
        registradoEm:momento
      });
    });
    saldos[produtoId]={geladeira,seco};
    atualizarTotais();
    const status=document.getElementById("status-"+produtoId);
    if(status) status.textContent="Salvo agora · Geladeira: "+geladeira+" · Parte seca: "+seco;
    botao.textContent="Salvo";
    mostrarToast(nomeProduto(produto)+" atualizado no estoque.","ok");
    setTimeout(()=>{if(botao.isConnected){botao.disabled=false;botao.textContent="Salvar produto";}},900);
  } catch(erro) {
    console.error("Falha ao salvar saldo do produto:",erro);
    mostrarToast("Não foi possível salvar este produto. Verifique as permissões de estoque e movimentosEstoque.","erro");
    botao.disabled=false;
    botao.textContent="Salvar produto";
  }
}
