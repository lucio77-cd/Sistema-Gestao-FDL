// Estoque da cozinha — página SÓ DE CONSULTA (não grava nada).
// Lê as vistorias que a contagem da cozinha já salva.
import { db } from "./firebase-config.js";
import { protegerPagina } from "./auth-guard.js";
import { mostrarToast } from "./toast.js";
import { escapeHtml } from "./status.js";
import { collection, query, where, getDocs } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
const DIAS_CURTO = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const DIAS_LONGO = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const POR_PAGINA = 15;

let estabelecimento = null;
let itensPorId = new Map();
let vistorias = []; // da mais recente para a mais antiga
let filtroSituacao = "";
let diasVisiveis = POR_PAGINA;
let carregadoEm = 0;

// ---------- utilidades ----------
const pad = (n) => String(n).padStart(2, "0");
const num = (n) => Number(n || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
const normalizar = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");

function dataDaVistoria(v) {
  const x = v.data;
  if (x && typeof x.toDate === "function") return x.toDate();
  if (x instanceof Date) return x;
  if (v.dia) return new Date(v.dia + "T12:00:00");
  return new Date(0);
}
const hora = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dataCurta = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
const diaCurto = (d) => `${DIAS_CURTO[d.getDay()]}, ${dataCurta(d)}`;
const diaLongo = (d) => `${DIAS_LONGO[d.getDay()]}, ${d.getDate()} de ${MESES[d.getMonth()]}`;
const maiuscula = (t) => t.charAt(0).toLocaleUpperCase("pt-BR") + t.slice(1);
const mesmoDia = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function minimoDe(itemId) {
  const m = itensPorId.get(itemId)?.estoqueMinimo;
  return m === null || m === undefined || m === "" ? null : Number(m);
}
// "zerado" | "baixo" | "ok"
function situacao(entrada) {
  const q = Number(entrada.quantidade) || 0;
  if (q === 0) return "zerado";
  const min = minimoDe(entrada.itemId);
  return min !== null && q <= min ? "baixo" : "ok";
}
const ROTULO = { ok: "Em dia", baixo: "Acabando", zerado: "Acabou" };

function passaBusca(entrada) {
  const termo = normalizar($("est-busca").value.trim());
  return !termo || normalizar(entrada.nome).includes(termo);
}

// Última contagem CONFERIDA do item em uma vistoria mais antiga que a posição `indice`.
function anterior(itemId, indice) {
  for (let i = indice + 1; i < vistorias.length; i++) {
    const e = (vistorias[i].itens || []).find((x) => x.itemId === itemId && x.conferido);
    if (e) return { quantidade: Number(e.quantidade) || 0, data: dataDaVistoria(vistorias[i]) };
  }
  return null;
}

function agrupar(entradas) {
  const grupos = new Map();
  entradas.forEach((e) => {
    const g = String(e.grupo || "").trim() || "Sem grupo";
    if (!grupos.has(g)) grupos.set(g, []);
    grupos.get(g).push(e);
  });
  const porNome = (a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR", { sensitivity: "base" });
  return [...grupos.entries()]
    .sort(([a], [b]) => (a === "Sem grupo") - (b === "Sem grupo") || a.localeCompare(b, "pt-BR"))
    .map(([nome, lista]) => [nome, lista.sort(porNome)]);
}

// ---------- carregamento ----------
protegerPagina(async ({ estabelecimento: atual }) => {
  estabelecimento = atual;
  $("nome-estabelecimento").textContent = atual.nome;
  await carregar();
});

async function carregar() {
  const filtro = where("estabelecimentoId", "==", estabelecimento.id);
  try {
    const [itensSnap, vistSnap] = await Promise.all([
      getDocs(query(collection(db, "cozinhaItens"), filtro)),
      getDocs(query(collection(db, "cozinhaVistorias"), filtro))
    ]);
    itensPorId = new Map(itensSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
    vistorias = vistSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((v) => v.excluida !== true);
    vistorias.sort((a, b) => dataDaVistoria(b) - dataDaVistoria(a));
    carregadoEm = Date.now();
    $("est-carregando").hidden = true;
    render();
  } catch (erro) {
    console.error("Falha ao carregar o estoque da cozinha:", erro);
    $("est-carregando").hidden = false;
    $("est-carregando").textContent = "Não foi possível carregar. Confira a conexão e tente “Atualizar”.";
  }
}

// ---------- renderização ----------
function render() {
  const temDados = vistorias.length > 0;
  $("est-vazio").hidden = temDados;
  $("est-atual").hidden = !temDados;
  $("est-historico").hidden = !temDados;
  if (!temDados) return;
  renderAtual();
  renderHistoricoDia();
  renderMatriz();
}

function cartao(e, indice) {
  const sit = situacao(e);
  const q = Number(e.quantidade) || 0;
  const min = minimoDe(e.itemId);
  const ant = anterior(e.itemId, indice);
  let variacao = "";
  if (ant) {
    const dif = q - ant.quantidade;
    const seta = dif > 0 ? "↑" : dif < 0 ? "↓" : "=";
    variacao = `<span class="est-var">${seta}${dif !== 0 ? " " + num(Math.abs(dif)) : ""}</span> desde ${dataCurta(ant.data)}`;
  }
  const meta = [variacao, min !== null ? `mínimo ${num(min)}` : ""].filter(Boolean).join(" · ");
  return `<article class="est-card est-card--${sit}">
    <div class="est-card-nome">${escapeHtml(e.nome)}</div>
    <div class="est-card-linha">
      <div class="est-qtd">${sit === "zerado" ? "0" : num(q)}<small>${escapeHtml(e.unidade || "un.")}</small></div>
      <span class="est-tag est-tag--${sit}">${ROTULO[sit]}</span>
    </div>
    ${meta ? `<div class="est-card-meta">${meta}</div>` : ""}
  </article>`;
}

function renderAtual() {
  const v = vistorias[0];
  const d = dataDaVistoria(v);
  $("est-quando").textContent = `${maiuscula(diaLongo(d))} · ${hora(d)}`;

  const dias = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
  const idade = $("est-idade");
  idade.hidden = dias < 2;
  if (!idade.hidden) idade.textContent = `Contagem de ${dias} dias atrás`;

  const todas = v.itens || [];
  const conferidas = todas.filter((e) => e.conferido);
  const cont = { ok: 0, baixo: 0, zerado: 0 };
  conferidas.forEach((e) => cont[situacao(e)]++);
  $("est-r-total").textContent = conferidas.length;
  $("est-r-ok").textContent = cont.ok;
  $("est-r-baixo").textContent = cont.baixo;
  $("est-r-zerado").textContent = cont.zerado;

  const visiveis = conferidas.filter((e) => {
    if (!passaBusca(e)) return false;
    const s = situacao(e);
    return filtroSituacao === "" || (filtroSituacao === "zerado" ? s === "zerado" : s !== "ok");
  });
  // Dentro de cada grupo, o que mais precisa de atenção vem primeiro.
  const peso = { zerado: 0, baixo: 1, ok: 2 };
  const grupos = agrupar(visiveis).map(([nome, lista]) => [nome, lista.sort((a, b) => peso[situacao(a)] - peso[situacao(b)])]);
  $("est-grupos").innerHTML = grupos.length
    ? grupos.map(([nome, lista]) => `<h3 class="est-grupo-titulo"><span>${escapeHtml(nome)}</span><small>${lista.length} ${lista.length === 1 ? "item" : "itens"}</small></h3>
        <div class="est-cards">${lista.map((e) => cartao(e, 0)).join("")}</div>`).join("")
    : `<p class="mensagem-vazio">${conferidas.length ? "Nenhum item encontrado com esse filtro." : "Nenhum item foi conferido nesta contagem."}</p>`;

  const naoConf = todas.filter((e) => !e.conferido && passaBusca(e));
  const det = $("est-nao-conferidos");
  det.hidden = naoConf.length === 0;
  $("est-nao-conferidos-titulo").textContent = `Itens não conferidos (${naoConf.length})`;
  $("est-nao-conferidos-lista").innerHTML = naoConf
    .sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR"))
    .map((e) => `<div class="est-nc-item"><span>${escapeHtml(e.nome)}</span><span>${num(e.quantidade)} ${escapeHtml(e.unidade || "un.")}</span></div>`).join("");
}

function renderHistoricoDia() {
  const alvo = $("est-hist-dia");
  const lista = vistorias.slice(0, diasVisiveis);
  let html = lista.map((v, i) => {
    const d = dataDaVistoria(v);
    const conf = (v.itens || []).filter((e) => e.conferido);
    const cont = { baixo: 0, zerado: 0 };
    conf.forEach((e) => { const s = situacao(e); if (s !== "ok") cont[s]++; });
    const mostrados = conf.filter(passaBusca);
    const corpo = agrupar(mostrados).map(([nome, itens]) =>
      `<h3 class="est-grupo-titulo"><span>${escapeHtml(nome)}</span><small>${itens.length}</small></h3>
       <div class="est-cards">${itens.map((e) => cartao(e, i)).join("")}</div>`).join("")
      || '<p class="mensagem-vazio">Nenhum item para mostrar.</p>';
    return `<details class="est-dia">
      <summary>
        <span class="est-dia-titulo">${escapeHtml(maiuscula(diaCurto(d)))} · ${hora(d)}<small>${conf.length} de ${v.totalItens ?? (v.itens || []).length} itens conferidos</small></span>
        <span class="est-dia-badges">
          ${cont.zerado ? `<span class="est-tag est-tag--zerado">${cont.zerado} acabou</span>` : ""}
          ${cont.baixo ? `<span class="est-tag est-tag--baixo">${cont.baixo} acabando</span>` : ""}
          ${!cont.zerado && !cont.baixo ? '<span class="est-tag est-tag--ok">Tudo em dia</span>' : ""}
        </span>
      </summary>
      <div class="est-dia-corpo">
        <div class="est-dia-acoes"><button type="button" class="btn btn-secundario" data-copiar="${escapeHtml(v.id)}">Copiar texto para WhatsApp</button></div>
        ${corpo}
      </div>
    </details>`;
  }).join("");
  if (vistorias.length > diasVisiveis) {
    html += `<button type="button" class="btn btn-secundario est-mais" id="est-mais">Mostrar contagens mais antigas (${vistorias.length - diasVisiveis})</button>`;
  }
  alvo.innerHTML = html;
}

function renderMatriz() {
  const n = Number($("est-matriz-qtd").value) || 7;
  const cols = vistorias.slice(0, n);
  // Itens que aparecem em alguma das contagens mostradas; nome/grupo vêm da mais recente.
  const itens = new Map();
  cols.forEach((v) => (v.itens || []).forEach((e) => { if (!itens.has(e.itemId)) itens.set(e.itemId, e); }));
  const entradas = [...itens.values()].filter(passaBusca);
  if (!entradas.length) { $("est-matriz").innerHTML = '<p class="mensagem-vazio" style="padding:1rem">Nenhum item para mostrar.</p>'; return; }

  const cab = cols.map((v) => { const d = dataDaVistoria(v); return `<th scope="col">${dataCurta(d)}<small>${DIAS_CURTO[d.getDay()]} ${hora(d)}</small></th>`; }).join("");
  let corpo = "";
  agrupar(entradas).forEach(([grupo, lista]) => {
    corpo += `<tr class="est-m-grupo"><td colspan="${cols.length + 1}">${escapeHtml(grupo)}</td></tr>`;
    lista.forEach((e) => {
      corpo += `<tr><th scope="row" class="est-col-nome">${escapeHtml(e.nome)}</th>`;
      cols.forEach((v) => {
        const x = (v.itens || []).find((y) => y.itemId === e.itemId);
        if (!x) corpo += '<td class="est-m-vazio">·</td>';
        else if (!x.conferido) corpo += '<td class="est-m-nc" title="Não conferido">–</td>';
        else { const s = situacao(x); corpo += `<td class="${s === "ok" ? "" : "est-m-" + s}">${num(x.quantidade)}</td>`; }
      });
      corpo += "</tr>";
    });
  });
  $("est-matriz").innerHTML = `<table class="est-matriz"><thead><tr><th scope="col" class="est-col-nome">Item</th>${cab}</tr></thead><tbody>${corpo}</tbody></table>`;
}

// ---------- texto para WhatsApp (mesmo formato da contagem) ----------
function textoWhatsApp(v) {
  const d = dataDaVistoria(v);
  const linha = (e) => { const q = Number(e.quantidade) || 0; return q === 0 ? `• ${e.nome} — ACABOU` : `• ${e.nome} — ${num(q)} ${e.unidade || "un."}`; };
  const linhas = ["📦 ESTOQUE DA COZINHA", d.toLocaleDateString("pt-BR"), ""];
  const conf = (v.itens || []).filter((e) => e.conferido);
  if (!conf.length) linhas.push("Nenhum item conferido.");
  agrupar(conf).forEach(([nome, lista], i) => {
    if (i > 0) linhas.push("");
    linhas.push(`*${nome}*`);
    lista.forEach((e) => linhas.push(linha(e)));
  });
  return linhas.join("\n");
}

async function copiar(texto) {
  try { await navigator.clipboard.writeText(texto); return true; }
  catch {
    const t = document.createElement("textarea");
    t.value = texto; t.style.position = "fixed"; t.style.opacity = "0";
    document.body.appendChild(t); t.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { /* ignora */ }
    t.remove();
    return ok;
  }
}

// ---------- eventos ----------
$("est-busca").addEventListener("input", render);
document.querySelectorAll(".est-chip").forEach((b) => b.addEventListener("click", () => {
  filtroSituacao = b.dataset.filtro;
  document.querySelectorAll(".est-chip").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  renderAtual();
}));
document.querySelectorAll(".est-visao").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".est-visao").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
  $("est-hist-dia").hidden = b.dataset.hist !== "dia";
  $("est-hist-item").hidden = b.dataset.hist !== "item";
}));
$("est-matriz-qtd").addEventListener("change", renderMatriz);
$("est-hist-dia").addEventListener("click", async (e) => {
  if (e.target.closest("#est-mais")) { diasVisiveis += POR_PAGINA; renderHistoricoDia(); return; }
  const btn = e.target.closest("[data-copiar]");
  if (!btn) return;
  const v = vistorias.find((x) => x.id === btn.dataset.copiar);
  if (!v) return;
  mostrarToast((await copiar(textoWhatsApp(v))) ? "Texto copiado." : "Não foi possível copiar.", "ok");
});
$("est-atualizar").addEventListener("click", async () => { await carregar(); mostrarToast("Atualizado."); });
// Ao voltar para o app (celular ou aba do computador), recarrega se os dados já estiverem velhos.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && estabelecimento && Date.now() - carregadoEm > 120000) carregar();
});
