import { db } from "./firebase-config.js";
import { protegerPagina } from "./auth-guard.js";
import { iniciarNavegacao } from "./nav.js";
import { mostrarToast } from "./toast.js";
import {
  collection, query, where, getDocs, addDoc, doc, updateDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

iniciarNavegacao();

const $ = id => document.getElementById(id);
const form = $("form-oferta");
const lista = $("ofertas-lista");
let estabelecimento = null;
let registros = [];
let editandoId = null;
let salvando = false;
let grafico = null;

protegerPagina(async ({ estabelecimento: atual }) => {
  estabelecimento = atual;
  $("nome-estabelecimento").textContent = atual.nome;
  definirDataOfertaHoje();
  await carregarRegistros();
});

function hojeLocal() {
  const agora = new Date();
  const ano = agora.getFullYear();
  const mes = String(agora.getMonth() + 1).padStart(2, "0");
  const dia = String(agora.getDate()).padStart(2, "0");
  return `${ano}-${mes}-${dia}`;
}

// A data da oferta pode ser hoje ou um dia que passou (quem esqueceu de
// registrar ainda consegue lançar depois). Data futura não faz sentido.
function definirDataOfertaHoje() {
  const campo = $("oferta-vencimento");
  campo.value = hojeLocal();
  campo.max = hojeLocal();
  campo.readOnly = false;
}

function dataPt(valor) {
  if (!valor) return "—";
  const partes = valor.split("-");
  return partes.length === 3 ? partes[2] + "/" + partes[1] + "/" + partes[0] : valor;
}

function dataValida(valor) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor || "")) return false;
  const partes = valor.split("-").map(Number);
  const data = new Date(Date.UTC(partes[0], partes[1] - 1, partes[2]));
  return data.getUTCFullYear() === partes[0] &&
    data.getUTCMonth() === partes[1] - 1 &&
    data.getUTCDate() === partes[2];
}

function escapar(valor) {
  return String(valor ?? "").replace(/[&<>"']/g, caractere => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[caractere]);
}

// ---------- Nome do produto (uma grafia só por produto) ----------
// "Pão de queijo", "pao de queijo" e "Pão  de queijo " são o mesmo produto.
// Sem isso, cada grafia vira uma série separada no gráfico e na sugestão.

function limparNome(nome) {
  return String(nome ?? "").trim().replace(/\s+/g, " ");
}

function chaveNome(nome) {
  return limparNome(nome)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase("pt-BR");
}

// Se já existe um registro com esse produto, reaproveita a grafia mais recente.
function nomeCanonico(nome) {
  const limpo = limparNome(nome);
  const chave = chaveNome(limpo);
  const existente = registros.find(r => chaveNome(r.produtoNome) === chave);
  return existente ? limparNome(existente.produtoNome) : limpo;
}

function nomesConhecidos() {
  const porChave = new Map();
  registros.forEach(r => {
    const nome = limparNome(r.produtoNome);
    const chave = chaveNome(nome);
    if (nome && !porChave.has(chave)) porChave.set(chave, nome); // registros já vêm do mais recente
  });
  return [...porChave.values()].sort((a, b) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }));
}

function atualizarSugestoesDeNome() {
  const datalist = $("oferta-produtos-lista");
  if (!datalist) return;
  datalist.replaceChildren(...nomesConhecidos().map(nome => new Option(nome)));
}

async function carregarRegistros() {
  lista.innerHTML = '<p class="mensagem-vazio">Carregando registros…</p>';
  try {
    const snap = await getDocs(query(
      collection(db, "ofertasPadaria"),
      where("estabelecimentoId", "==", estabelecimento.id)
    ));
    registros = snap.docs.map(item => ({ id: item.id, ...item.data() }))
      .sort((a, b) => String(b.dataVencimento || "").localeCompare(String(a.dataVencimento || "")));
    atualizarResumo();
    atualizarFiltro();
    atualizarSugestoesDeNome();
    renderizarLista();
    renderizarSugestoes();
    renderizarGrafico();
  } catch (erro) {
    console.error("Falha ao carregar histórico de ofertas:", erro);
    lista.innerHTML = '<p class="mensagem-vazio">Não foi possível carregar os registros. Confira as permissões da coleção ofertasPadaria no Firestore.</p>';
    $("oferta-resumo-grafico").textContent = "Histórico indisponível.";
    mostrarToast("Não foi possível carregar o histórico de ofertas.", "erro");
  }
}

function atualizarResumo() {
  const produtos = new Set(registros.map(r => chaveNome(r.produtoNome)).filter(Boolean));
  $("ofertas-total-registros").textContent = String(registros.length);
  $("ofertas-total-unidades").textContent = String(registros.reduce((total, r) => total + (Number(r.quantidade) || 0), 0));
  $("ofertas-total-produtos").textContent = String(produtos.size);
}

function atualizarFiltro() {
  const filtro = $("oferta-filtro-produto");
  const anterior = filtro.value;
  const nomes = nomesConhecidos();
  filtro.replaceChildren(new Option("Todos os produtos", ""));
  nomes.forEach(nome => filtro.add(new Option(nome, nome)));
  if (nomes.includes(anterior)) filtro.value = anterior;
}

function renderizarLista() {
  if (!registros.length) {
    lista.innerHTML = '<div class="estado-vazio"><p>Nenhuma oferta registrada ainda.</p><span class="legenda">Registre o produto no dia do vencimento, quando ele entrar em oferta.</span></div>';
    return;
  }
  lista.innerHTML = registros.map(r => {
    const oferta = Number(r.quantidade) || 0;
    const produzida = Number(r.quantidadeProduzida) || 0;
    const detalheProducao = produzida > 0
      ? '<p>Produzidas: <strong>' + produzida + '</strong> · sobra de <strong>' + Math.round((oferta / produzida) * 100) + '%</strong></p>'
      : '';
    const textoQuantidade = oferta === 0
      ? '<strong>0</strong> unidade(s) em oferta — sem sobra'
      : '<strong>' + oferta + '</strong> unidade(s) colocada(s) em oferta';
    return '<article class="oferta-item" data-id="' + escapar(r.id) + '">' +
      '<div><h3>' + escapar(r.produtoNome) + '</h3>' +
      '<p>Produção: <strong>' + dataPt(r.dataProducao) + '</strong> · Oferta/vencimento: <strong>' + dataPt(r.dataVencimento) + '</strong></p>' +
      '<p>' + textoQuantidade + '</p>' + detalheProducao + '</div>' +
      '<div class="oferta-item-acoes"><button type="button" class="btn-texto" data-acao="editar">Editar</button></div>' +
    '</article>';
  }).join("");
}

// ---------- Quanto vale produzir ----------
// Usa só os registros em que a quantidade produzida foi informada.
// Venda estimada por dia = produzido − colocado em oferta. A sugestão é essa
// média + 10% de folga. É uma estimativa simples e transparente, não uma
// previsão: dias em que acabou antes do fim escondem a demanda real.

function calcularSugestoes() {
  const grupos = new Map();
  registros.forEach(r => {
    const produzida = Number(r.quantidadeProduzida) || 0;
    if (produzida < 1) return;
    const chave = chaveNome(r.produtoNome);
    if (!grupos.has(chave)) grupos.set(chave, { nome: limparNome(r.produtoNome), n: 0, produzida: 0, oferta: 0 });
    const g = grupos.get(chave);
    g.n += 1;
    g.produzida += produzida;
    g.oferta += Number(r.quantidade) || 0;
  });

  return [...grupos.values()].map(g => {
    const mediaProduzida = g.produzida / g.n;
    const mediaOferta = g.oferta / g.n;
    const sobra = g.produzida > 0 ? g.oferta / g.produzida : 0;
    const mediaVendida = Math.max(0, mediaProduzida - mediaOferta);
    return {
      nome: g.nome,
      n: g.n,
      mediaProduzida,
      mediaOferta,
      sobra,
      sugerida: Math.max(1, Math.ceil(mediaVendida * 1.1)),
      confianca: g.n >= 10 ? "boa" : g.n >= 5 ? "razoável" : "poucos dados"
    };
  }).sort((a, b) => b.sobra - a.sobra || a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" }));
}

function formatarNumero(valor) {
  return (Math.round(valor * 10) / 10).toLocaleString("pt-BR");
}

function renderizarSugestoes() {
  const alvo = $("ofertas-sugestao");
  if (!alvo) return;
  const sugestoes = calcularSugestoes();
  if (!sugestoes.length) {
    alvo.innerHTML = '<p class="mensagem-vazio">Ainda não há dados. Informe a quantidade produzida ao registrar as ofertas (e registre também os dias em que nada sobrou).</p>';
    return;
  }
  alvo.innerHTML = sugestoes.map(s => {
    let conselho = "Sobra dentro do esperado: mantenha a produção e acompanhe.";
    if (s.sobra >= 0.3) conselho = "Sobra alta: vale reduzir a produção para perto da sugestão.";
    else if (s.sobra <= 0.1) conselho = "Sobra baixa: se costuma faltar, pode produzir um pouco mais.";
    const aviso = s.confianca === "poucos dados"
      ? " Poucos registros (" + s.n + "): use como referência, não como regra."
      : "";
    return '<article class="oferta-item">' +
      '<div><h3>' + escapar(s.nome) + '</h3>' +
      '<p>Produzindo em média <strong>' + formatarNumero(s.mediaProduzida) + '</strong> · vão para oferta <strong>' + formatarNumero(s.mediaOferta) + '</strong> (<strong>' + Math.round(s.sobra * 100) + '%</strong> de sobra)</p>' +
      '<p>Sugestão: produzir cerca de <strong>' + s.sugerida + '</strong> por dia · base de ' + s.n + ' registro(s), confiança ' + s.confianca + '.</p>' +
      '<p>' + escapar(conselho + aviso) + '</p></div>' +
    '</article>';
  }).join("");
}

function renderizarGrafico() {
  const filtro = $("oferta-filtro-produto").value;
  const dados = registros.filter(r => !filtro || r.produtoNome === filtro);
  const porDia = new Map();
  dados.forEach(r => {
    if (!r.dataVencimento) return;
    porDia.set(r.dataVencimento, (porDia.get(r.dataVencimento) || 0) + (Number(r.quantidade) || 0));
  });
  const dias = [...porDia.keys()].sort();
  const canvas = $("grafico-ofertas");
  const vazio = $("oferta-grafico-vazio");
  const area = $("oferta-grafico-area");
  if (grafico) {
    grafico.destroy();
    grafico = null;
  }
  if (!dias.length) {
    canvas.hidden = true;
    area.hidden = true;
    vazio.hidden = false;
    $("oferta-resumo-grafico").textContent = filtro
      ? "Nenhum registro histórico para " + filtro + "."
      : "O gráfico aparecerá depois do primeiro registro.";
    return;
  }
  canvas.hidden = false;
  area.hidden = false;
  vazio.hidden = true;
  const total = dias.reduce((soma, dia) => soma + porDia.get(dia), 0);
  $("oferta-resumo-grafico").textContent = filtro
    ? filtro + " · " + dias.length + " dia(s) com registro · " + total + " unidade(s) em oferta"
    : dias.length + " dia(s) com registro · " + total + " unidade(s) em oferta no histórico";
  grafico = new Chart(canvas, {
    type: "bar",
    data: {
      labels: dias.map(dataPt),
      datasets: [{ label: "Unidades em oferta", data: dias.map(dia => porDia.get(dia)), borderRadius: 5 }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: contexto => contexto.parsed.y + " unidade(s)" } }
      },
      scales: {
        y: { beginAtZero: true, ticks: { precision: 0 } },
        x: { ticks: { maxTicksLimit: 9, maxRotation: 0, minRotation: 0 } }
      }
    }
  });
}

function limparFormulario() {
  form.reset();
  $("oferta-quantidade").value = "1";
  $("oferta-produzida").value = "";
  editandoId = null;
  definirDataOfertaHoje();
  $("oferta-form-titulo").textContent = "Registrar produto em oferta";
  $("oferta-salvar").textContent = "Salvar registro";
  $("oferta-cancelar").hidden = true;
}

function editar(id) {
  const registro = registros.find(r => r.id === id);
  if (!registro) return;
  editandoId = id;
  $("oferta-produto").value = registro.produtoNome || "";
  $("oferta-producao").value = registro.dataProducao || "";
  $("oferta-vencimento").value = registro.dataVencimento || "";
  $("oferta-vencimento").max = hojeLocal();
  $("oferta-quantidade").value = String(registro.quantidade ?? 1);
  $("oferta-produzida").value = registro.quantidadeProduzida ? String(registro.quantidadeProduzida) : "";
  $("oferta-form-titulo").textContent = "Corrigir registro de oferta";
  $("oferta-salvar").textContent = "Salvar correção";
  $("oferta-cancelar").hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

form.addEventListener("submit", async evento => {
  evento.preventDefault();
  if (salvando || !estabelecimento) return;
  const produtoNome = nomeCanonico($("oferta-produto").value);
  const dataProducao = $("oferta-producao").value;
  const dataVencimento = $("oferta-vencimento").value;
  const quantidade = Number($("oferta-quantidade").value);
  const textoProduzida = $("oferta-produzida").value.trim();
  const produzida = textoProduzida === "" ? null : Number(textoProduzida);

  const datasValidas = dataValida(dataProducao) && dataValida(dataVencimento) &&
    dataProducao <= dataVencimento &&
    dataVencimento <= hojeLocal();

  if (!produtoNome || produtoNome.length > 160 || !datasValidas) {
    mostrarToast("Confira o produto e as datas: a oferta não pode ser de um dia futuro, e a produção não pode ser depois do vencimento.", "erro");
    return;
  }

  // Quantidade em oferta: 0 só vale quando a produção foi informada
  // (é o registro de um dia em que nada sobrou).
  const quantidadeOk = Number.isInteger(quantidade) && quantidade >= 0 && quantidade <= 1000000;
  const produzidaOk = produzida === null ||
    (Number.isInteger(produzida) && produzida >= 1 && produzida <= 1000000 && produzida >= quantidade);
  if (!quantidadeOk || !produzidaOk || (quantidade === 0 && produzida === null)) {
    mostrarToast(
      quantidade === 0 && produzida === null
        ? "Para registrar um dia sem sobra (0 em oferta), informe também a quantidade produzida."
        : "Confira as quantidades: a produzida não pode ser menor que a colocada em oferta.",
      "erro"
    );
    return;
  }

  salvando = true;
  $("oferta-salvar").disabled = true;
  const dados = {
    produtoNome,
    dataProducao,
    dataVencimento,
    quantidade,
    atualizadoEm: serverTimestamp()
  };
  if (produzida !== null) dados.quantidadeProduzida = produzida;
  try {
    if (editandoId) {
      await updateDoc(doc(db, "ofertasPadaria", editandoId), dados);
      mostrarToast("Registro corrigido.");
    } else {
      await addDoc(collection(db, "ofertasPadaria"), {
        ...dados,
        estabelecimentoId: estabelecimento.id,
        criadoEm: serverTimestamp()
      });
      mostrarToast("Oferta registrada no histórico.");
    }
    limparFormulario();
    await carregarRegistros();
  } catch (erro) {
    console.error("Falha ao salvar oferta:", erro);
    const usouCampoNovo = produzida !== null || quantidade === 0;
    mostrarToast(
      erro && erro.code === "permission-denied" && usouCampoNovo
        ? "Não salvou: as regras do Firestore ainda não aceitam a quantidade produzida. Publique o firestore.rules atualizado no Firebase ou deixe esse campo em branco."
        : "Não foi possível salvar. Confira as regras do Firestore.",
      "erro"
    );
  } finally {
    salvando = false;
    $("oferta-salvar").disabled = false;
  }
});

$("oferta-cancelar").addEventListener("click", limparFormulario);
$("oferta-filtro-produto").addEventListener("change", renderizarGrafico);
lista.addEventListener("click", evento => {
  const botao = evento.target.closest('button[data-acao="editar"]');
  if (!botao) return;
  const id = botao.closest("[data-id]")?.dataset.id;
  if (id) editar(id);
});
