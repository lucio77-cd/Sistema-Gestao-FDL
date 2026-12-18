import { db } from "./firebase-config.js";
import { protegerPagina } from "./auth-guard.js";
import { iniciarNavegacao } from "./nav.js";
import { mostrarToast } from "./toast.js";
import { categoriaEhPrateleira, CATEGORIAS_BEBIDA, OPCOES_EMBALAGEM, OPCOES_VOLUME, chaveOpcao } from "./opcoes-produto.js";
import { calcularStatus, formatarDiasRestantes, seloHtml, escapeHtml } from "./status.js";
import { collection, query, where, getDocs, addDoc, doc, updateDoc, deleteDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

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
  renderizarOpcoesProdutos();
}
function renderizarOpcoesProdutos(){
  const atual=seletor.value;
  seletor.innerHTML='<option value="">Selecione uma bebida</option>'+produtos.filter(p=>!categoriaEhPrateleira(p)).map(p=>`<option value="${escapeHtml(p.id)}">${escapeHtml([p.nome,p.marca,p.variante,p.embalagem,p.volume].filter(Boolean).join(" · "))}</option>`).join("");
  if(atual&&produtos.some(p=>p.id===atual))seletor.value=atual;
}
// ---------- Novo produto (direto desta tela) ----------
$("bebida-novo-categoria").innerHTML=CATEGORIAS_BEBIDA.map(c=>`<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
$("bebida-novo-embalagem").innerHTML='<option value="">—</option>'+OPCOES_EMBALAGEM.map(c=>`<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
$("bebida-novo-volume").innerHTML='<option value="">—</option>'+OPCOES_VOLUME.map(c=>`<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
let criandoProduto=false;
async function cadastrarProdutoBebida(){
  if(criandoProduto||!estabelecimento)return;
  const nome=$("bebida-novo-nome").value.trim().replace(/\s+/g," "),marca=$("bebida-novo-marca").value.trim();
  const categoria=$("bebida-novo-categoria").value,embalagem=$("bebida-novo-embalagem").value,volume=$("bebida-novo-volume").value;
  const textoCusto=$("bebida-novo-custo").value.trim().replace(",","."),custo=textoCusto===""?null:Number(textoCusto);
  if(!nome||nome.length>160||marca.length>100||(custo!==null&&(!Number.isFinite(custo)||custo<0||custo>1000000))){
    mostrarToast("Informe o nome do produto e confira o preço de custo.","erro");return;
  }
  const existente=produtos.find(p=>chaveOpcao(p.nome)===chaveOpcao(nome)&&chaveOpcao(p.marca)===chaveOpcao(marca)&&chaveOpcao(p.embalagem)===chaveOpcao(embalagem)&&chaveOpcao(p.volume)===chaveOpcao(volume));
  if(existente){
    if(!categoriaEhPrateleira(existente)){
      seletor.value=existente.id;$("bebida-novo-produto").open=false;
      mostrarToast(`"${existente.nome}" já estava cadastrado. Selecionei o produto.`);
    }else mostrarToast(`"${existente.nome}" já existe como produto da prateleira.`,"erro");
    return;
  }
  criandoProduto=true;const botao=$("bebida-novo-salvar");botao.disabled=true;
  try{
    const dados={estabelecimentoId:estabelecimento.id,nome,marca,categoria,embalagem,volume,localEstoque:"geladeira",locaisEstoque:["geladeira","seco"],precoCusto:custo,ativo:true,criadoEm:serverTimestamp(),atualizadoEm:serverTimestamp()};
    const ref=await addDoc(collection(db,"produtos"),dados);
    produtos.push({id:ref.id,...dados,criadoEm:null,atualizadoEm:null});
    produtos.sort((a,b)=>String(a.nome||"").localeCompare(String(b.nome||""),"pt-BR"));
    renderizarOpcoesProdutos();seletor.value=ref.id;
    ["bebida-novo-nome","bebida-novo-marca","bebida-novo-custo"].forEach(id=>$(id).value="");
    $("bebida-novo-embalagem").value="";$("bebida-novo-volume").value="";$("bebida-novo-produto").open=false;
    mostrarToast(`Produto "${nome}" cadastrado. Agora informe a quantidade e o vencimento.`+(custo===null?" Sem preço de custo, o valor da perda ficará R$ 0,00.":""));
    $("bebida-quantidade").focus();
  }catch(erro){console.error(erro);mostrarToast("Não foi possível cadastrar o produto. Confira as permissões do Firestore.","erro");}
  finally{criandoProduto=false;botao.disabled=false;}
}
$("bebida-novo-salvar").addEventListener("click",cadastrarProdutoBebida);
["bebida-novo-nome","bebida-novo-marca","bebida-novo-custo"].forEach(id=>$(id).addEventListener("keydown",e=>{if(e.key!=="Enter")return;e.preventDefault();cadastrarProdutoBebida();}));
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
  const termo=chaveOpcao($("bebida-busca").value);
  const itens=lotes.filter(x=>(filtro==="todos"||(filtro==="ativos"?ativo(x):!ativo(x)))&&(!termo||chaveOpcao(x.produtoNome).includes(termo)));
  if(!itens.length){lista.innerHTML=`<p class="mensagem-vazio">${termo?"Nenhum lote encontrado para essa busca.":"Nenhum lote neste filtro."}</p>`;return;}
  const padrao=Number(estabelecimento.diasAlertaPadrao??3);
  lista.innerHTML=itens.map(x=>{
    const encerrado=!ativo(x), status=calcularStatus(x.dataVencimento,Number(x.diasAlerta??padrao),false);
    return `<article class="doce-card ${encerrado?"doce-card--encerrado":""}" data-id="${escapeHtml(x.id)}">
      <div class="doce-card-conteudo"><div class="doce-card-titulo"><h3>${escapeHtml(x.produtoNome||"Bebida")}</h3>${encerrado?'<span class="selo selo--sem-validade">Encerrado</span>':seloHtml(status.status)}</div>
      <div class="doce-card-dados"><span>${Number(x.quantidade)||0} unidades</span><span>${escapeHtml(x.local||"—")}</span><span>Vencimento: <strong>${String(x.dataVencimento||"").split("-").reverse().join("/")||"—"}</strong></span><span>${encerrado?"Fora de acompanhamento":formatarDiasRestantes(status.diasRestantes)}</span></div></div>
      <div class="doce-card-acoes">${encerrado?"":'<button type="button" class="btn-texto" data-acao="editar">Editar</button><button type="button" class="btn-texto" data-acao="encerrar">Encerrar lote</button>'}<button type="button" class="btn-texto" data-acao="excluir">Excluir</button></div>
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
  const produtoIdAlvo=editando?lotes.find(l=>l.id===editando)?.produtoId:produto.id;
  const duplicado=lotes.find(l=>l.id!==editando&&!l.encerrado&&Number(l.quantidade)>0&&l.produtoId===produtoIdAlvo&&Number(l.quantidade)===quantidade&&l.dataVencimento===dataVencimento&&l.local===local);
  if(duplicado){
    mostrarToast("Este lote já está cadastrado (mesmo produto, quantidade, local e vencimento). Edite o lote existente.","erro");return;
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
$("bebida-busca").addEventListener("input",renderizar);
lista.addEventListener("click",async e=>{
  const b=e.target.closest("button[data-acao]");if(!b)return;
  const card=b.closest("[data-id]"),id=card?.dataset.id;
  if(b.dataset.acao==="editar"){editar(id);return;}
  if(b.dataset.acao==="excluir"){
    if(!confirm("Excluir este lote de vez? Use isto para lançamentos errados. Vendas e perdas já registradas não são apagadas."))return;
    b.disabled=true;
    try{await deleteDoc(doc(db,"lotes",id));if(editando===id)limpar();mostrarToast("Lote excluído.");await carregarLotes();}
    catch(erro){console.error(erro);mostrarToast("Não foi possível excluir o lote. Confira as permissões do Firestore.","erro");b.disabled=false;}
    return;
  }
  if(b.dataset.acao==="encerrar"){
    if(!confirm("Encerrar este lote? Ele continuará no histórico."))return;
    b.disabled=true;
    try{await updateDoc(doc(db,"lotes",id),{encerrado:true,motivoEncerramento:"retirado",encerradoEm:serverTimestamp()});mostrarToast("Lote encerrado.");await carregarLotes();}
    catch(erro){console.error(erro);mostrarToast("Não foi possível encerrar o lote.","erro");b.disabled=false;}
  }
});
