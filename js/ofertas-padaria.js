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

function definirDataOfertaHoje() {
  $("oferta-vencimento").value = hojeLocal();
  $("oferta-vencimento").readOnly = false;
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
    renderizarLista();
    renderizarGrafico();
  } catch (erro) {
    console.error("Falha ao carregar histórico de ofertas:", erro);
    lista.innerHTML = '<p class="mensagem-vazio">Não foi possível carregar os registros. Confira as permissões da coleção ofertasPadaria no Firestore.</p>';
    $("oferta-resumo-grafico").textContent = "Histórico indisponível.";
    mostrarToast("Não foi possível carregar o histórico de ofertas.", "erro");
  }
}

function atualizarResumo() {
  const produtos = new Set(registros.map(r => String(r.produtoNome || "").trim().toLocaleLowerCase("pt-BR")).filter(Boolean));
  $("ofertas-total-registros").textContent = String(registros.length);
  $("ofertas-total-unidades").textContent = String(registros.reduce((total, r) => total + (Number(r.quantidade) || 0), 0));
  $("ofertas-total-produtos").textContent = String(produtos.size);
}

function atualizarFiltro() {
  const filtro = $("oferta-filtro-produto");
  const anterior = filtro.value;
  const nomes = [...new Set(registros.map(r => String(r.produtoNome || "").trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }));
  filtro.replaceChildren(new Option("Todos os produtos", ""));
  nomes.forEach(nome => filtro.add(new Option(nome, nome)));
  if (nomes.includes(anterior)) filtro.value = anterior;
}

function renderizarLista() {
  if (!registros.length) {
    lista.innerHTML = '<div class="estado-vazio"><p>Nenhuma oferta registrada ainda.</p><span class="legenda">Registre o produto somente no dia do vencimento, quando ele entrar em oferta.</span></div>';
    return;
  }
  lista.innerHTML = registros.map(r =>
    '<article class="oferta-item" data-id="' + escapar(r.id) + '">' +
      '<div><h3>' + escapar(r.produtoNome) + '</h3>' +
      '<p>Produção: <strong>' + dataPt(r.dataProducao) + '</strong> · Oferta/vencimento: <strong>' + dataPt(r.dataVencimento) + '</strong></p>' +
      '<p><strong>' + (Number(r.quantidade) || 0) + '</strong> unidade(s) colocada(s) em oferta</p></div>' +
      '<div class="oferta-item-acoes"><button type="button" class="btn-texto" data-acao="editar">Editar</button></div>' +
    '</article>'
  ).join("");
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
    ? filtro + " · " + dias.length + " dia(s) com oferta · " + total + " unidade(s)"
    : dias.length + " dia(s) com oferta · " + total + " unidade(s) no histórico";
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
  editandoId = null;
  $("oferta-vencimento").readOnly = false;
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
  $("oferta-vencimento").readOnly = true;
  $("oferta-quantidade").value = String(registro.quantidade || 1);
  $("oferta-form-titulo").textContent = "Corrigir registro de oferta";
  $("oferta-salvar").textContent = "Salvar correção";
  $("oferta-cancelar").hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

form.addEventListener("submit", async evento => {
  evento.preventDefault();
  if (salvando || !estabelecimento) return;
  const produtoNome = $("oferta-produto").value.trim();
  const dataProducao = $("oferta-producao").value;
  const dataVencimento = $("oferta-vencimento").value;
  const quantidade = Number($("oferta-quantidade").value);
  const registroOriginal = editandoId ? registros.find(r => r.id === editandoId) : null;

  const datasValidas = dataValida(dataProducao) && dataValida(dataVencimento) &&
    dataProducao <= dataVencimento &&
    (registroOriginal ? dataVencimento === registroOriginal.dataVencimento : dataVencimento === hojeLocal());

  if (!produtoNome || produtoNome.length > 160 || !datasValidas ||
      !Number.isInteger(quantidade) || quantidade < 1 || quantidade > 1000000) {
    mostrarToast("A oferta deve ser registrada no próprio dia do vencimento. Confira também a produção e a quantidade.", "erro");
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
    mostrarToast("Não foi possível salvar. Confira as regras do Firestore.", "erro");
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
