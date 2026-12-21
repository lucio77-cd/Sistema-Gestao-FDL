import { db } from "./firebase-config.js";
import { protegerPagina } from "./auth-guard.js";
import { mostrarToast } from "./toast.js";
import { confirmarAcao } from "./modal.js";
import { escapeHtml } from "./status.js";
import {
  collection, query, where, getDocs, addDoc, doc, updateDoc, deleteField, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
const MESES = ["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
const MESES_CURTO = ["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"];
const DIAS_CURTO = ["Dom","Seg","Ter","Qua","Qui","Sex","Sáb"];
const DIAS_LONGO = ["domingo","segunda-feira","terça-feira","quarta-feira","quinta-feira","sexta-feira","sábado"];

// ---------- datas (sempre no fuso local, no formato AAAA-MM-DD) ----------
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => { const [a, m, d] = s.split("-").map(Number); return new Date(a, m - 1, d); };
const somarDias = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const inicioSemana = (s) => somarDias(s, -parse(s).getDay());
const inicioMes = (s) => { const d = parse(s); return iso(new Date(d.getFullYear(), d.getMonth(), 1)); };
const fimMes = (s) => { const d = parse(s); return iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)); };
const hojeISO = () => iso(new Date());
function somarMeses(s, n) {
  const d = parse(s);
  const alvo = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const ultimo = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate();
  alvo.setDate(Math.min(d.getDate(), ultimo));
  return iso(alvo);
}
const maiuscula = (t) => t.charAt(0).toLocaleUpperCase("pt-BR") + t.slice(1);
const normalizar = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");

// ---------- estado ----------
let estabelecimento = null;
let pedidos = [];
let editandoId = null;
let salvando = false;
const estado = { visao: "semana", ref: hojeISO() };

try {
  const salvo = localStorage.getItem("fdl-pedidos-visao");
  if (["dia", "semana", "mes"].includes(salvo)) estado.visao = salvo;
} catch { /* sem armazenamento: usa o padrão */ }

protegerPagina(async ({ estabelecimento: atual }) => {
  estabelecimento = atual;
  $("nome-estabelecimento").textContent = atual.nome;
  await carregar();
});

async function carregar() {
  try {
    const snap = await getDocs(query(collection(db, "pedidos"), where("estabelecimentoId", "==", estabelecimento.id)));
    pedidos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  } catch (erro) {
    console.error("Falha ao carregar pedidos:", erro);
    $("ped-lista").innerHTML = '<p class="mensagem-vazio">Não foi possível carregar os pedidos. Confira a conexão e as regras do Firestore (coleção "pedidos").</p>';
  }
}

// ---------- período e filtros ----------
function periodo() {
  const { visao, ref } = estado;
  if (visao === "dia") return { ini: ref, fim: ref };
  if (visao === "semana") { const ini = inicioSemana(ref); return { ini, fim: somarDias(ini, 6) }; }
  return { ini: inicioMes(ref), fim: fimMes(ref) };
}

function passaFiltros(p) {
  const cat = $("ped-f-categoria").value;
  const tipo = $("ped-f-tipo").value;
  const sit = $("ped-f-status").value;
  const busca = normalizar($("ped-f-busca").value.trim());
  if (p.status === "cancelado" && !$("ped-f-cancelados").checked) return false;
  if (cat && p.categoria !== cat && p.categoria !== "ambos") return false;
  if (tipo && p.tipo !== tipo) return false;
  if (sit && p.status !== sit) return false;
  if (busca && !normalizar(p.cliente).includes(busca)) return false;
  return true;
}

const ordenar = (a, b) => (a.data + a.horario).localeCompare(b.data + b.horario) || a.cliente.localeCompare(b.cliente, "pt-BR");
const temSalgados = (p) => p.categoria === "salgados" || p.categoria === "ambos";
const temBolos = (p) => p.categoria === "bolos" || p.categoria === "ambos";
const atrasado = (p) => p.status === "pendente" && p.data < hojeISO();

// ---------- renderização ----------
function render() {
  document.querySelectorAll(".ped-visao").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.visao === estado.visao)));
  const { ini, fim } = periodo();
  $("ped-periodo").textContent = maiuscula(rotuloPeriodo(ini, fim));

  const visiveis = pedidos.filter(passaFiltros);
  const doPeriodo = visiveis.filter((p) => p.data >= ini && p.data <= fim);
  const ativos = doPeriodo.filter((p) => p.status !== "cancelado");
  $("ped-r-total").textContent = ativos.length;
  $("ped-r-salgados").textContent = ativos.filter(temSalgados).length;
  $("ped-r-bolos").textContent = ativos.filter(temBolos).length;
  $("ped-r-entregas").textContent = ativos.filter((p) => p.tipo === "entrega").length;

  const cal = $("ped-calendario");
  const titulo = $("ped-lista-titulo");
  const lista = $("ped-lista");

  if (estado.visao === "mes") {
    cal.hidden = false;
    cal.innerHTML = htmlMes(visiveis);
    titulo.hidden = false;
    titulo.textContent = `Pedidos de ${rotuloDia(estado.ref)}`;
    const dodia = visiveis.filter((p) => p.data === estado.ref).sort(ordenar);
    lista.innerHTML = dodia.length ? dodia.map(htmlPedido).join("") : '<p class="mensagem-vazio">Nenhum pedido neste dia.</p>';
  } else if (estado.visao === "dia") {
    cal.hidden = true;
    titulo.hidden = false;
    titulo.textContent = maiuscula(rotuloDia(estado.ref));
    const dodia = visiveis.filter((p) => p.data === estado.ref).sort(ordenar);
    lista.innerHTML = dodia.length ? dodia.map(htmlPedido).join("") : '<p class="mensagem-vazio">Nenhum pedido neste dia.</p>';
  } else {
    cal.hidden = true;
    titulo.hidden = true;
    lista.innerHTML = htmlSemana(ini, visiveis);
  }
}

function rotuloDia(s) {
  const d = parse(s);
  return `${DIAS_LONGO[d.getDay()]}, ${d.getDate()} de ${MESES[d.getMonth()]}${s === hojeISO() ? " (hoje)" : ""}`;
}

function rotuloPeriodo(ini, fim) {
  if (estado.visao === "dia") return rotuloDia(ini);
  if (estado.visao === "mes") { const d = parse(estado.ref); return `${MESES[d.getMonth()]} de ${d.getFullYear()}`; }
  const a = parse(ini), b = parse(fim);
  return a.getMonth() === b.getMonth()
    ? `${a.getDate()} a ${b.getDate()} de ${MESES[b.getMonth()]}`
    : `${a.getDate()} ${MESES_CURTO[a.getMonth()]} a ${b.getDate()} ${MESES_CURTO[b.getMonth()]}`;
}

function htmlSemana(ini, visiveis) {
  const hoje = hojeISO();
  let html = "";
  for (let i = 0; i < 7; i++) {
    const dia = somarDias(ini, i);
    const d = parse(dia);
    const doDia = visiveis.filter((p) => p.data === dia).sort(ordenar);
    const ativos = doDia.filter((p) => p.status !== "cancelado").length;
    html += `<button type="button" class="ped-grupo-cab" data-abrir-dia="${dia}" data-hoje="${dia === hoje ? 1 : 0}">
      <span>${DIAS_CURTO[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}${dia === hoje ? " · hoje" : ""}</span>
      <small>${ativos ? `${ativos} pedido${ativos > 1 ? "s" : ""}` : "sem pedidos"}</small></button>`;
    html += doDia.length ? doDia.map(htmlPedido).join("") : '<p class="ped-grupo-vazio">Nenhum pedido.</p>';
  }
  return html;
}

function htmlMes(visiveis) {
  const hoje = hojeISO();
  const mesRef = parse(estado.ref).getMonth();
  const primeiro = inicioSemana(inicioMes(estado.ref));
  const ultimo = somarDias(inicioSemana(fimMes(estado.ref)), 6);
  const porDia = new Map();
  visiveis.forEach((p) => {
    if (p.status === "cancelado") return;
    if (!porDia.has(p.data)) porDia.set(p.data, []);
    porDia.get(p.data).push(p);
  });

  let html = '<div class="ped-mes" role="grid">' + DIAS_CURTO.map((n) => `<div class="ped-mes-cab" role="columnheader">${n}</div>`).join("");
  for (let dia = primeiro; dia <= ultimo; dia = somarDias(dia, 1)) {
    const d = parse(dia);
    const lista = porDia.get(dia) || [];
    const sal = lista.filter(temSalgados).length;
    const bol = lista.filter(temBolos).length;
    const total = lista.length;
    const nivel = total === 0 ? 0 : total <= 2 ? 1 : total <= 5 ? 2 : 3;
    const temAtraso = lista.some(atrasado);
    html += `<button type="button" class="ped-dia" role="gridcell" data-dia="${dia}" data-nivel="${nivel}"
      data-fora="${d.getMonth() === mesRef ? 0 : 1}" data-hoje="${dia === hoje ? 1 : 0}" data-sel="${dia === estado.ref ? 1 : 0}"
      aria-label="${escapeHtml(rotuloDia(dia))}: ${total} pedido${total === 1 ? "" : "s"}">
      <span class="ped-dia-num">${d.getDate()}</span>
      <span class="ped-chips">${sal ? `<span class="ped-chip ped-chip--salgados" title="Salgados">${sal}</span>` : ""}${bol ? `<span class="ped-chip ped-chip--bolos" title="Bolos">${bol}</span>` : ""}</span>
      ${temAtraso ? '<span class="ped-dia-atraso" title="Pedido pendente de dia anterior"></span>' : ""}
    </button>`;
  }
  return html + "</div>";
}

const ROTULO_CATEGORIA = { salgados: "🥟 Salgados", bolos: "🎂 Bolos", ambos: "🥟🎂 Salgados e bolos" };

function htmlPedido(p) {
  const atras = atrasado(p);
  const classes = ["pedido", `pedido--${p.categoria}`, `pedido--${p.status}`];
  if (atras) classes.push("pedido--atrasado");
  const tipoTag = p.tipo === "entrega"
    ? '<span class="ped-tag ped-tag--entrega">🚚 Nós levamos</span>'
    : '<span class="ped-tag ped-tag--retirada">🛍️ Cliente retira</span>';
  const catTag = `<span class="ped-tag ped-tag--${p.categoria === "ambos" ? "salgados" : p.categoria}">${ROTULO_CATEGORIA[p.categoria] || ""}</span>`;
  const estadoTag = p.status === "concluido" ? '<span class="ped-tag ped-tag--ok">✓ Concluído</span>'
    : p.status === "cancelado" ? '<span class="ped-tag ped-tag--atrasado">Cancelado</span>'
    : atras ? '<span class="ped-tag ped-tag--atrasado">Atrasado</span>' : "";
  const meta = [
    p.tipo === "entrega" && p.endereco ? `📍 ${escapeHtml(p.endereco)}` : "",
    p.telefone ? `📞 ${escapeHtml(p.telefone)}` : "",
    p.observacoes ? `📝 ${escapeHtml(p.observacoes)}` : ""
  ].filter(Boolean).join(" · ");
  const acoes = p.status === "cancelado" ? "" : `
    <div class="pedido-acoes">
      ${p.status === "concluido"
        ? `<button type="button" class="btn btn-secundario" data-acao="reabrir" data-id="${escapeHtml(p.id)}">Desfazer conclusão</button>`
        : `<button type="button" class="btn" data-acao="concluir" data-id="${escapeHtml(p.id)}">${p.tipo === "entrega" ? "Marcar como entregue" : "Marcar como retirado"}</button>`}
      <button type="button" class="btn btn-secundario" data-acao="editar" data-id="${escapeHtml(p.id)}">Editar</button>
      <button type="button" class="btn btn-secundario ped-btn-cancelar" data-acao="cancelar" data-id="${escapeHtml(p.id)}">Cancelar pedido</button>
    </div>`;
  return `<article class="${classes.join(" ")}">
    <div class="pedido-hora">${escapeHtml(p.horario)}</div>
    <div class="pedido-topo"><strong class="pedido-cliente">${escapeHtml(p.cliente)}</strong>${tipoTag}${catTag}${estadoTag}</div>
    <p class="pedido-itens">${escapeHtml(p.itens)}</p>
    ${meta ? `<p class="pedido-meta">${meta}</p>` : ""}
    ${acoes}
  </article>`;
}

// ---------- navegação do calendário ----------
function mover(sentido) {
  if (estado.visao === "dia") estado.ref = somarDias(estado.ref, sentido);
  else if (estado.visao === "semana") estado.ref = somarDias(estado.ref, 7 * sentido);
  else estado.ref = somarMeses(estado.ref, sentido);
  render();
}
$("ped-anterior").addEventListener("click", () => mover(-1));
$("ped-proximo").addEventListener("click", () => mover(1));
$("ped-hoje").addEventListener("click", () => { estado.ref = hojeISO(); render(); });
document.querySelectorAll(".ped-visao").forEach((b) => b.addEventListener("click", () => {
  estado.visao = b.dataset.visao;
  try { localStorage.setItem("fdl-pedidos-visao", estado.visao); } catch { /* ignora */ }
  render();
}));
["ped-f-categoria", "ped-f-tipo", "ped-f-status", "ped-f-cancelados"].forEach((id) => $(id).addEventListener("change", render));
$("ped-f-busca").addEventListener("input", render);

$("ped-calendario").addEventListener("click", (e) => {
  const b = e.target.closest("[data-dia]");
  if (!b) return;
  estado.ref = b.dataset.dia;
  render();
  $("ped-lista-titulo").scrollIntoView({ behavior: "smooth", block: "nearest" });
});
$("ped-lista").addEventListener("click", async (e) => {
  const cab = e.target.closest("[data-abrir-dia]");
  if (cab) { estado.ref = cab.dataset.abrirDia; estado.visao = "dia"; render(); return; }
  const btn = e.target.closest("[data-acao]");
  if (!btn) return;
  const p = pedidos.find((x) => x.id === btn.dataset.id);
  if (!p) return;
  const acao = btn.dataset.acao;
  if (acao === "editar") abrirForm(p);
  else if (acao === "concluir") await mudarStatus(p, "concluido", "Pedido concluído.");
  else if (acao === "reabrir") await mudarStatus(p, "pendente", "Pedido voltou para pendente.");
  else if (acao === "cancelar") {
    const ok = await confirmarAcao({
      titulo: "Cancelar este pedido?",
      mensagem: `Pedido de ${p.cliente} (${p.horario}). Ele continua no histórico, marcado como cancelado.`,
      textoConfirmar: "Cancelar pedido", textoCancelar: "Voltar", perigo: true
    });
    if (ok) await mudarStatus(p, "cancelado", "Pedido cancelado.");
  }
});

async function mudarStatus(p, status, mensagem) {
  try {
    await updateDoc(doc(db, "pedidos", p.id), { status, atualizadoEm: serverTimestamp() });
    p.status = status;
    mostrarToast(mensagem);
    render();
  } catch (erro) {
    console.error(erro);
    mostrarToast("Não foi possível atualizar o pedido.", "erro");
  }
}

// ---------- formulário ----------
const form = $("ped-form");
const radio = (nome) => form.querySelector(`input[name="${nome}"]:checked`).value;
const marcar = (nome, valor) => { const r = form.querySelector(`input[name="${nome}"][value="${valor}"]`); if (r) r.checked = true; };
const atualizarEndereco = () => { $("ped-endereco-campo").hidden = radio("ped-tipo") !== "entrega"; };
form.querySelectorAll('input[name="ped-tipo"]').forEach((r) => r.addEventListener("change", atualizarEndereco));

function abrirForm(p = null) {
  editandoId = p ? p.id : null;
  form.reset();
  $("ped-form-titulo").textContent = p ? "Editar pedido" : "Novo pedido";
  $("ped-salvar").textContent = p ? "Salvar alterações" : "Salvar pedido";
  $("ped-data").value = p ? p.data : estado.ref;
  if (p) {
    $("ped-cliente").value = p.cliente;
    $("ped-horario").value = p.horario;
    marcar("ped-tipo", p.tipo);
    marcar("ped-categoria", p.categoria);
    $("ped-endereco").value = p.endereco || "";
    $("ped-itens").value = p.itens;
    $("ped-telefone").value = p.telefone || "";
    $("ped-obs").value = p.observacoes || "";
  }
  atualizarEndereco();
  $("ped-form-painel").hidden = false;
  $("ped-form-painel").scrollIntoView({ behavior: "smooth", block: "start" });
  $("ped-cliente").focus({ preventScroll: true });
}
function fecharForm() {
  $("ped-form-painel").hidden = true;
  editandoId = null;
  form.reset();
}
$("ped-novo").addEventListener("click", () => abrirForm());
$("ped-cancelar-form").addEventListener("click", fecharForm);

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (salvando || !estabelecimento) return;
  const tipo = radio("ped-tipo");
  const dados = {
    cliente: $("ped-cliente").value.trim(),
    data: $("ped-data").value,
    horario: $("ped-horario").value,
    tipo,
    categoria: radio("ped-categoria"),
    itens: $("ped-itens").value.trim(),
    status: "pendente"
  };
  const endereco = $("ped-endereco").value.trim();
  const telefone = $("ped-telefone").value.trim();
  const observacoes = $("ped-obs").value.trim();
  if (tipo === "entrega" && endereco) dados.endereco = endereco;
  if (telefone) dados.telefone = telefone;
  if (observacoes) dados.observacoes = observacoes;

  if (!dados.cliente || !dados.itens || !/^\d{4}-\d{2}-\d{2}$/.test(dados.data) || !/^\d{2}:\d{2}$/.test(dados.horario)) {
    mostrarToast("Preencha nome, data, horário e itens do pedido.", "erro");
    return;
  }

  salvando = true;
  $("ped-salvar").disabled = true;
  try {
    if (editandoId) {
      const atual = pedidos.find((x) => x.id === editandoId);
      dados.status = atual?.status || "pendente";
      // updateDoc só altera os campos enviados; campos opcionais esvaziados precisam ser removidos.
      const envio = { ...dados, atualizadoEm: serverTimestamp() };
      ["endereco", "telefone", "observacoes"].forEach((c) => { if (!(c in dados)) envio[c] = deleteField(); });
      await updateDoc(doc(db, "pedidos", editandoId), envio);
      const indice = pedidos.findIndex((x) => x.id === editandoId);
      const novo = { ...atual, ...dados };
      ["endereco", "telefone", "observacoes"].forEach((c) => { if (!(c in dados)) delete novo[c]; });
      pedidos[indice] = novo;
      mostrarToast("Pedido atualizado.");
    } else {
      const ref = await addDoc(collection(db, "pedidos"), {
        ...dados,
        estabelecimentoId: estabelecimento.id,
        criadoEm: serverTimestamp(),
        atualizadoEm: serverTimestamp()
      });
      pedidos.push({ id: ref.id, estabelecimentoId: estabelecimento.id, ...dados });
      mostrarToast("Pedido salvo.");
    }
    estado.ref = dados.data;
    fecharForm();
    render();
  } catch (erro) {
    console.error("Falha ao salvar pedido:", erro);
    mostrarToast("Não foi possível salvar o pedido. Confira as regras do Firestore.", "erro");
  } finally {
    salvando = false;
    $("ped-salvar").disabled = false;
  }
});
