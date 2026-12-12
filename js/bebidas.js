import { db } from "./firebase-config.js";
import { protegerPagina } from "./auth-guard.js";
import { iniciarNavegacao } from "./nav.js";
import { mostrarToast } from "./toast.js";
import { categoriaEhPrateleira } from "./opcoes-produto.js";
import { calcularStatus, formatarDiasRestantes, seloHtml, escapeHtml } from "./status.js";
import { collection, query, where, getDocs, addDoc, doc, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

iniciarNavegacao();
const $=id=>document.getElementById(id);
let estabelecimento=null, produtos=[], lotes=[], editando=null, salvando=false;
const form=$("form-bebida"), lista=$("bebida-lista"), seletor=$("bebida-produto");

protegerPagina(async ({estabelecimento: atual})=>{
  estabelecimento=atual; $("nome-estabelecimento").textContent=atual.nome;
  await Promise.all([carregarProdutos(),carregarLotes()]);
});

async function carregarProdutos(){
  const snap=await getDocs(query(collection(db,"produtos"),where("estabelecimentoId","==",estabelecimento.id)));
  produtos=snap.docs.map(d=>({id:d.id,...d.data()})).filter(p=>p.ativo!==false)
    .sort((a,b)=>String(a.nome||"").localeCompare(String(b.nome||""),"pt-BR"));
  seletor.innerHTML='<option value="">Selecione uma bebida</option>'+produtos.filter(p=>!categoriaEhPrateleira(p)).map(p=>`<option value="${escapeHtml(p.id)}">${escapeHtml([p.nome,p.marca,p.variante,p.embalagem,p.volume].filter(Boolean).join(" · "))}</option>`).join("");
}
async function carregarLotes(){
  lista.innerHTML='<p class="mensagem-vazio">Carregando lotes…</p>';
  try{
    const snap=await getDocs(query(collection(db,"lotes"),where("estabelecimentoId","==",estabelecimento.id)));
    lotes=snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>String(a.dataVencimento||"").localeCompare(String(b.dataVencimento||"")));
    renderizar();
  }catch(e){console.error(e);lista.innerHTML='<p class="mensagem-vazio">Não foi possível carregar os lotes. Confira as regras do Firestore.</p>';}
}
function renderizar(){
  const filtro=$("bebida-filtro").value;
  const ativo=x=>!x.encerrado && Number(x.quantidade)>0;
  const itens=lotes.filter(x=>filtro==="todos"||(filtro==="ativos"?ativo(x):!ativo(x)));
  if(!itens.length){lista.innerHTML='<p class="mensagem-vazio">Nenhum lote neste filtro.</p>';return;}
  const padrao=Number(estabelecimento.diasAlertaPadrao??3);
  lista.innerHTML=itens.map(x=>{
    const encerrado=!ativo(x), status=calcularStatus(x.dataVencimento,Number(x.diasAlerta??padrao),false);
    return `<article class="doce-card ${encerrado?"doce-card--encerrado":""}" data-id="${escapeHtml(x.id)}">
      <div class="doce-card-conteudo"><div class="doce-card-titulo"><h3>${escapeHtml(x.produtoNome||"Bebida")}</h3>${encerrado?'<span class="selo selo--sem-validade">Encerrado</span>':seloHtml(status.status)}</div>
      <div class="doce-card-dados"><span>${Number(x.quantidade)||0} unidades</span><span>${escapeHtml(x.local||"—")}</span><span>Vencimento: <strong>${String(x.dataVencimento||"").split("-").reverse().join("/")||"—"}</strong></span><span>${encerrado?"Fora de acompanhamento":formatarDiasRestantes(status.diasRestantes)}</span></div></div>
      <div class="doce-card-acoes">${encerrado?"":'<button type="button" class="btn-texto" data-acao="editar">Editar</button><button type="button" class="btn-texto" data-acao="encerrar">Encerrar lote</button>'}</div>
    </article>`;
  }).join("");
}
function limpar(){
  form.reset();$("bebida-quantidade").value="1";editando=null;
  $("bebida-form-titulo").textContent="Adicionar lote de bebida";
  $("bebida-salvar").textContent="Salvar lote";$("bebida-cancelar").hidden=true;
  seletor.disabled=false;
}
function editar(id){
  const x=lotes.find(l=>l.id===id);if(!x)return;
  editando=id;seletor.value=x.produtoId;seletor.disabled=true;
  $("bebida-local").value=x.local||"Geladeira";$("bebida-quantidade").value=String(x.quantidade??1);
  $("bebida-validade").value=x.dataVencimento||"";
  $("bebida-form-titulo").textContent="Editar lote de bebida";$("bebida-salvar").textContent="Salvar alterações";$("bebida-cancelar").hidden=false;
  form.scrollIntoView({behavior:"smooth",block:"center"});
}
form.addEventListener("submit",async e=>{
  e.preventDefault();if(salvando||!estabelecimento)return;
  const produto=produtos.find(p=>p.id===seletor.value),quantidade=Number($("bebida-quantidade").value),dataVencimento=$("bebida-validade").value,local=$("bebida-local").value;
  if((!produto&&!editando)||!Number.isInteger(quantidade)||quantidade<1||quantidade>1000000||!/^\d{4}-\d{2}-\d{2}$/.test(dataVencimento)||!["Geladeira","Estoque seco"].includes(local)){
    mostrarToast("Confira produto, quantidade, local e vencimento.","erro");return;
  }
  salvando=true;$("bebida-salvar").disabled=true;
  try{
    if(editando){
      await updateDoc(doc(db,"lotes",editando),{quantidade,local,dataVencimento});
      mostrarToast("Lote atualizado.");
    }else{
      const nome=[produto.marca,produto.nome,produto.variante,produto.embalagem,produto.volume].filter(Boolean).join(" · ");
      await addDoc(collection(db,"lotes"),{estabelecimentoId:estabelecimento.id,produtoId:produto.id,produtoNome:nome||produto.nome,precoCusto:Number(produto.precoCusto)||0,diasAlerta:produto.diasAlerta??null,quantidade,local,dataVencimento,promocaoAtiva:false,precoPromocional:null});
      mostrarToast("Lote registrado.");
    }
    limpar();await carregarLotes();
  }catch(erro){console.error(erro);mostrarToast("Não foi possível salvar. Confira as permissões do Firestore.","erro");}
  finally{salvando=false;$("bebida-salvar").disabled=false;}
});
$("bebida-cancelar").addEventListener("click",limpar);
$("bebida-filtro").addEventListener("change",renderizar);
lista.addEventListener("click",async e=>{
  const b=e.target.closest("button[data-acao]");if(!b)return;
  const card=b.closest("[data-id]"),id=card?.dataset.id;
  if(b.dataset.acao==="editar"){editar(id);return;}
  if(b.dataset.acao==="encerrar"){
    if(!confirm("Encerrar este lote? Ele continuará no histórico."))return;
    b.disabled=true;
    try{await updateDoc(doc(db,"lotes",id),{encerrado:true,motivoEncerramento:"retirado",encerradoEm:serverTimestamp()});mostrarToast("Lote encerrado.");await carregarLotes();}
    catch(erro){console.error(erro);mostrarToast("Não foi possível encerrar o lote.","erro");b.disabled=false;}
  }
});
