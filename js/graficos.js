import { db } from "./firebase-config.js";
import { protegerPagina } from "./auth-guard.js";
import { iniciarNavegacao } from "./nav.js";
import { formatarMoeda } from "./status.js";
import { collection, query, where, getDocs } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { OPCOES_CATEGORIA, OPCOES_EMBALAGEM, CHAVE_SEM_VALOR, chaveOpcao, rotuloPadronizado } from "./opcoes-produto.js";

iniciarNavegacao();

const $ = id => document.getElementById(id);
const COR = { vencido: "#c0453a", atencao: "#d9902f", bebida: "#3478b8", prateleira: "#3a9a8a", vendido: "#4a9a5c", padaria: "#8a63b8" };
const GRADE = "rgba(128,128,128,.22)";
const charts = {};
const dados = { lotes: [], doces: [], saidas: [], ofertas: [] };

let sessoesHistorico = [];
let contagensHistorico = [];
let movimentosHistoricoEstoque = [];
let produtosHistorico = [];
let chartHistorico = null;
let produtosEstoqueGrafico = [];
let saldosEstoqueGrafico = {};
let localEstoqueGrafico = "geladeira";
let chartEstoqueGerente = null;
const filtrosEstoqueGrafico = { categoria: new Set(), embalagem: new Set() };

protegerPagina(async ({ estabelecimento }) => {
  $("nome-estabelecimento").textContent = estabelecimento.nome;
  await carregarVencimentos(estabelecimento.id);

  // O histórico das vistorias é complementar. Se as coleções históricas não
  // estiverem acessíveis, os gráficos de vencimento continuam funcionando.
  try {
    const [sessoesSnap, contagensSnap, produtosSnap, movimentosSnap] = await Promise.all([
      getDocs(query(collection(db, "vistoriasEstoque"), where("estabelecimentoId", "==", estabelecimento.id))),
      getDocs(query(collection(db, "contagensEstoque"), where("estabelecimentoId", "==", estabelecimento.id))),
      getDocs(query(collection(db, "produtos"), where("estabelecimentoId", "==", estabelecimento.id))),
      getDocs(query(collection(db, "movimentosEstoque"), where("estabelecimentoId", "==", estabelecimento.id)))
    ]);
    sessoesHistorico = sessoesSnap.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(s => s.status === "finalizada");
    contagensHistorico = contagensSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    movimentosHistoricoEstoque = movimentosSnap.docs.map(d => ({ id:d.id, ...d.data() }))
      .filter(m => m.tipo === "contagem" && m.origem === "estoque-produto");
    produtosHistorico = produtosSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    iniciarHistoricoVistorias();
  } catch (erroHistorico) {
    console.error("Não foi possível carregar o histórico das vistorias:", erroHistorico);
    $("resumo-historico-vistorias").textContent =
      "Histórico indisponível. Verifique as permissões de leitura de vistoriasEstoque, contagensEstoque e produtos no Firestore.";
    $("area-grafico-historico-vistorias").hidden = true;
  }

  await carregarEstoqueParaGrafico(estabelecimento.id);
});

// ---------- Utilidades ----------

function dataDoMovimento(m) {
  const valor = m.registradoEm || m.criadoEm;
  if (valor && typeof valor.toDate === "function") return valor.toDate();
  if (valor instanceof Date) return valor;
  if (typeof valor === "string" || typeof valor === "number") {
    const d = new Date(valor);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function inicioDoDia(data = new Date()) {
  const d = new Date(data);
  d.setHours(0, 0, 0, 0);
  return d;
}

function lerDia(texto) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(texto || ""))) return null;
  const [a, m, d] = texto.split("-").map(Number);
  return new Date(a, m - 1, d);
}

function diasAte(texto, hoje) {
  const d = lerDia(texto);
  return d ? Math.round((d - hoje) / 86400000) : null;
}

function corTexto() {
  return getComputedStyle(document.body).color;
}

// Eixo com cores que acompanham o tema claro/escuro da página.
function eixo(extra = {}) {
  return { ...extra, grid: { color: GRADE }, ticks: { color: corTexto(), ...(extra.ticks || {}) } };
}

function legenda(posicao = "bottom") {
  return { display: true, position: posicao, labels: { color: corTexto() } };
}

// Desenha (ou esconde, se config for nulo) um gráfico dentro da área do canvas.
function desenhar(id, vazioId, config, altura) {
  if (charts[id]) { charts[id].destroy(); delete charts[id]; }
  const canvas = $(id);
  const area = canvas.parentElement;
  const vazio = $(vazioId);
  if (!config) {
    canvas.hidden = true;
    area.style.height = "auto";
    vazio.hidden = false;
    return;
  }
  canvas.hidden = false;
  vazio.hidden = true;
  if (altura) area.style.height = altura + "px";
  charts[id] = new Chart(canvas, config);
}

function topo10(mapa, ordenar) {
  return [...mapa.entries()].map(([nome, v]) => ({ nome, ...v }))
    .sort(ordenar).slice(0, 10);
}

// ---------- Carregamento ----------

async function carregarVencimentos(estabelecimentoId) {
  const colecoes = ["lotes", "docesValidade", "saidas", "ofertasPadaria"];
  const resultados = await Promise.allSettled(colecoes.map(nome =>
    getDocs(query(collection(db, nome), where("estabelecimentoId", "==", estabelecimentoId)))
  ));
  const falhas = [];
  const linhas = resultados.map((r, i) => {
    if (r.status === "fulfilled") return r.value.docs.map(d => ({ id: d.id, ...d.data() }));
    console.error("Falha ao carregar " + colecoes[i] + ":", r.reason);
    falhas.push(colecoes[i]);
    return [];
  });
  dados.lotes = linhas[0];
  dados.doces = linhas[1].filter(d => d.tipoControle !== "padaria");
  dados.saidas = linhas[2];
  dados.ofertas = linhas[3];
  if (falhas.length) {
    const aviso = $("aviso-vencimentos");
    aviso.hidden = false;
    aviso.textContent = "Alguns dados não carregaram (" + falhas.join(", ") + "). Verifique as permissões do Firestore; os gráficos mostram só o que foi lido.";
  }
  $("filtro-janela-vencer").addEventListener("change", renderizarAVencer);
  $("filtro-periodo-perdas").addEventListener("change", renderizarPerdas);
  renderizarAVencer();
  renderizarPerdas();
}

// Lotes ativos de bebidas e de prateleira, em um formato único.
function itensAtivos() {
  const bebidas = dados.lotes
    .filter(l => !l.encerrado && Number(l.quantidade) > 0)
    .map(l => ({ origem: "Bebidas", nome: String(l.produtoNome || "Bebida"), quantidade: Number(l.quantidade), vencimento: l.dataVencimento, custo: Number(l.precoCusto) || 0 }));
  const prateleira = dados.doces
    .filter(d => d.ativo !== false && Number(d.quantidade) > 0)
    .map(d => ({ origem: "Prateleira", nome: String(d.nome || "Produto"), quantidade: Number(d.quantidade), vencimento: d.dataVencimento, custo: 0 }));
  return [...bebidas, ...prateleira];
}

// ---------- 1 e 2: o que vai vencer ----------

function renderizarAVencer() {
  const janela = Number($("filtro-janela-vencer").value) || 30;
  const hoje = inicioDoDia();
  const itens = itensAtivos()
    .map(i => ({ ...i, dias: diasAte(i.vencimento, hoje) }))
    .filter(i => i.dias !== null && i.dias <= janela - 1);

  const vencidos = itens.filter(i => i.dias < 0);
  const aVencer = itens.filter(i => i.dias >= 0);
  const soma = lista => lista.reduce((s, i) => s + i.quantidade, 0);
  $("total-a-vencer").textContent = String(soma(aVencer));
  $("total-vencidas-pendentes").textContent = String(soma(vencidos));
  $("custo-em-risco").textContent = formatarMoeda(itens.reduce((s, i) => s + i.quantidade * i.custo, 0));

  // Gráfico 1: unidades por dia de vencimento, separadas por origem.
  const rotulos = ["Já vencidos"];
  for (let i = 0; i < janela; i++) {
    const d = new Date(hoje);
    d.setDate(d.getDate() + i);
    rotulos.push(d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }));
  }
  const serie = origem => {
    const valores = new Array(janela + 1).fill(0);
    itens.filter(i => i.origem === origem).forEach(i => { valores[i.dias < 0 ? 0 : i.dias + 1] += i.quantidade; });
    return valores;
  };
  desenhar("grafico-vencer-dia", "sem-vencer-dia", itens.length ? {
    type: "bar",
    data: { labels: rotulos, datasets: [
      { label: "Bebidas", data: serie("Bebidas"), backgroundColor: COR.bebida, borderRadius: 3 },
      { label: "Prateleira", data: serie("Prateleira"), backgroundColor: COR.prateleira, borderRadius: 3 }
    ] },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: legenda(), tooltip: { callbacks: { label: ctx => ctx.dataset.label + ": " + ctx.parsed.y + " un." } } },
      scales: { x: eixo({ stacked: true, ticks: { maxTicksLimit: 9, maxRotation: 0, minRotation: 0 } }), y: eixo({ stacked: true, beginAtZero: true, ticks: { precision: 0 } }) }
    }
  } : null, 280);

  // Gráfico 2: produtos que pedem ação primeiro (vencidos + a vencer na janela).
  const porProduto = new Map();
  itens.forEach(i => {
    const atual = porProduto.get(i.nome) || { vencido: 0, avencer: 0 };
    if (i.dias < 0) atual.vencido += i.quantidade; else atual.avencer += i.quantidade;
    porProduto.set(i.nome, atual);
  });
  const top = topo10(porProduto, (a, b) => (b.vencido + b.avencer) - (a.vencido + a.avencer) || a.nome.localeCompare(b.nome, "pt-BR"));
  desenhar("grafico-vencer-produtos", "sem-vencer-produtos", top.length ? {
    type: "bar",
    data: { labels: top.map(p => p.nome), datasets: [
      { label: "Já vencidos", data: top.map(p => p.vencido), backgroundColor: COR.vencido, borderRadius: 3 },
      { label: "Vai vencer", data: top.map(p => p.avencer), backgroundColor: COR.atencao, borderRadius: 3 }
    ] },
    options: {
      indexAxis: "y", responsive: true, maintainAspectRatio: false,
      plugins: { legend: legenda(), tooltip: { callbacks: { label: ctx => ctx.dataset.label + ": " + ctx.parsed.x + " un." } } },
      scales: { x: eixo({ stacked: true, beginAtZero: true, ticks: { precision: 0 } }), y: eixo({ stacked: true, ticks: { autoSkip: false } }) }
    }
  } : null, Math.max(260, top.length * 40));
}

// ---------- 3 a 6: perdas, vendido x vencido e sobra da padaria ----------

function valorDaSaida(s) {
  return Number(s.valor) || (Number(s.quantidade) || 0) * (Number(s.precoCusto) || 0);
}

function renderizarPerdas() {
  const dias = Number($("filtro-periodo-perdas").value) || 180;
  const hoje = inicioDoDia();
  const inicio = new Date(hoje);
  inicio.setDate(inicio.getDate() - (dias - 1));
  const fim = new Date(hoje);
  fim.setHours(23, 59, 59, 999);

  const saidas = dados.saidas.map(s => ({ ...s, data: dataDoMovimento(s), quantidade: Number(s.quantidade) || 0 }))
    .filter(s => s.data && s.data >= inicio && s.data <= fim && s.quantidade > 0);
  const vencidas = saidas.filter(s => s.motivo === "vencido");
  const vendidas = saidas.filter(s => s.motivo === "vendido");

  const valorTotal = vencidas.reduce((t, s) => t + valorDaSaida(s), 0);
  const unidadesVencidas = vencidas.reduce((t, s) => t + s.quantidade, 0);
  const unidadesVendidas = vendidas.reduce((t, s) => t + s.quantidade, 0);
  const totalSaidas = unidadesVencidas + unidadesVendidas;
  $("total-perdido-valor").textContent = formatarMoeda(valorTotal);
  $("total-perdido-unidades").textContent = String(unidadesVencidas);
  $("taxa-perda").textContent = totalSaidas ? Math.round(unidadesVencidas / totalSaidas * 100) + "%" : "—";

  // Gráfico 3: valor perdido por mês.
  const meses = new Map();
  const cursor = new Date(inicio.getFullYear(), inicio.getMonth(), 1);
  while (cursor <= hoje) {
    meses.set(cursor.getFullYear() + "-" + String(cursor.getMonth() + 1).padStart(2, "0"), { rotulo: cursor.toLocaleDateString("pt-BR", { month: "short", year: "2-digit" }), valor: 0, unidades: 0 });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  vencidas.forEach(s => {
    const m = meses.get(s.data.getFullYear() + "-" + String(s.data.getMonth() + 1).padStart(2, "0"));
    if (m) { m.valor += valorDaSaida(s); m.unidades += s.quantidade; }
  });
  const listaMeses = [...meses.values()];
  desenhar("grafico-perda-mes", "sem-perda-mes", vencidas.length ? {
    type: "bar",
    data: { labels: listaMeses.map(m => m.rotulo), datasets: [{ label: "Perda (R$)", data: listaMeses.map(m => Math.round(m.valor * 100) / 100), backgroundColor: COR.vencido, borderRadius: 4 }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => formatarMoeda(ctx.parsed.y) + " · " + listaMeses[ctx.dataIndex].unidades + " un." } } },
      scales: { x: eixo(), y: eixo({ beginAtZero: true, ticks: { callback: v => formatarMoeda(v) } }) }
    }
  } : null, 260);

  // Gráfico 4: produtos que mais vencem.
  const perdaPorProduto = new Map();
  vencidas.forEach(s => {
    const nome = String(s.produtoNome || "Produto sem nome");
    const atual = perdaPorProduto.get(nome) || { unidades: 0, valor: 0 };
    atual.unidades += s.quantidade;
    atual.valor += valorDaSaida(s);
    perdaPorProduto.set(nome, atual);
  });
  const topPerdas = topo10(perdaPorProduto, (a, b) => b.unidades - a.unidades || b.valor - a.valor || a.nome.localeCompare(b.nome, "pt-BR"));
  desenhar("grafico-perda-produtos", "sem-perda-produtos", topPerdas.length ? {
    type: "bar",
    data: { labels: topPerdas.map(p => p.nome), datasets: [{ label: "Unidades vencidas", data: topPerdas.map(p => p.unidades), backgroundColor: COR.vencido, borderRadius: 4 }] },
    options: {
      indexAxis: "y", responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => ctx.parsed.x + " un. · " + formatarMoeda(topPerdas[ctx.dataIndex].valor) } } },
      scales: { x: eixo({ beginAtZero: true, ticks: { precision: 0 } }), y: eixo({ ticks: { autoSkip: false } }) }
    }
  } : null, Math.max(260, topPerdas.length * 38));

  // Gráfico 5: vendido x vencido por produto (só quem teve perda).
  const saidasPorProduto = new Map();
  saidas.forEach(s => {
    const nome = String(s.produtoNome || "Produto sem nome");
    const atual = saidasPorProduto.get(nome) || { vendido: 0, vencido: 0 };
    if (s.motivo === "vencido") atual.vencido += s.quantidade; else if (s.motivo === "vendido") atual.vendido += s.quantidade;
    saidasPorProduto.set(nome, atual);
  });
  const comPerda = new Map([...saidasPorProduto].filter(([, v]) => v.vencido > 0));
  const topComparacao = topo10(comPerda, (a, b) => b.vencido - a.vencido || a.nome.localeCompare(b.nome, "pt-BR"));
  desenhar("grafico-vendido-vencido", "sem-vendido-vencido", topComparacao.length ? {
    type: "bar",
    data: { labels: topComparacao.map(p => p.nome), datasets: [
      { label: "Vendido", data: topComparacao.map(p => p.vendido), backgroundColor: COR.vendido, borderRadius: 3 },
      { label: "Vencido", data: topComparacao.map(p => p.vencido), backgroundColor: COR.vencido, borderRadius: 3 }
    ] },
    options: {
      indexAxis: "y", responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: legenda(),
        tooltip: { callbacks: {
          label: ctx => ctx.dataset.label + ": " + ctx.parsed.x + " un.",
          afterBody: items => {
            const p = topComparacao[items[0].dataIndex];
            return "Perda: " + Math.round(p.vencido / (p.vendido + p.vencido) * 100) + "% das saídas";
          }
        } }
      },
      scales: { x: eixo({ stacked: true, beginAtZero: true, ticks: { precision: 0 } }), y: eixo({ stacked: true, ticks: { autoSkip: false } }) }
    }
  } : null, Math.max(260, topComparacao.length * 40));

  // Gráfico 6: sobra da produção da padaria.
  const porOferta = new Map();
  dados.ofertas.forEach(o => {
    const venc = lerDia(o.dataVencimento);
    const produzida = Number(o.quantidadeProduzida);
    if (!venc || venc < inicio || venc > fim || !(produzida >= 1)) return;
    const nome = String(o.produtoNome || "Produto");
    const atual = porOferta.get(nome) || { produzida: 0, sobra: 0 };
    atual.produzida += produzida;
    atual.sobra += Number(o.quantidade) || 0;
    porOferta.set(nome, atual);
  });
  const topSobra = topo10(porOferta, (a, b) => (b.sobra / b.produzida) - (a.sobra / a.produzida) || a.nome.localeCompare(b.nome, "pt-BR"));
  desenhar("grafico-sobra-padaria", "sem-sobra-padaria", topSobra.length ? {
    type: "bar",
    data: { labels: topSobra.map(p => p.nome), datasets: [{ label: "Sobra (%)", data: topSobra.map(p => Math.round(p.sobra / p.produzida * 100)), backgroundColor: COR.padaria, borderRadius: 4 }] },
    options: {
      indexAxis: "y", responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: ctx => ctx.parsed.x + "% · " + topSobra[ctx.dataIndex].sobra + " de " + topSobra[ctx.dataIndex].produzida + " un. sobraram" } } },
      scales: { x: eixo({ beginAtZero: true, max: 100, ticks: { callback: v => v + "%" } }), y: eixo({ ticks: { autoSkip: false } }) }
    }
  } : null, Math.max(240, topSobra.length * 38));
}


// ---------- Histórico das vistorias físicas ----------

function iniciarHistoricoVistorias() {
  const filtroTipo = document.getElementById("filtro-historico-tipo");
  const filtroEmbalagem = document.getElementById("filtro-historico-embalagem");
  const filtroProduto = document.getElementById("filtro-historico-produto");
  const filtroPeriodo = document.getElementById("filtro-historico-periodo");

  const tipos = [...new Set(produtosHistorico.map(p => String(p.categoria || "").trim()).filter(Boolean))]
    .sort((a,b) => a.localeCompare(b, "pt-BR"));
  const embalagens = [...new Set(produtosHistorico.map(p => String(p.embalagem || "").trim()).filter(Boolean))]
    .sort((a,b) => a.localeCompare(b, "pt-BR"));

  tipos.forEach(tipo => filtroTipo.add(new Option(tipo, tipo)));
  embalagens.forEach(embalagem => filtroEmbalagem.add(new Option(embalagem, embalagem)));

  function atualizarProdutos() {
    const tipo = filtroTipo.value;
    const embalagem = filtroEmbalagem.value;
    const anterior = filtroProduto.value;
    const filtrados = produtosHistorico.filter(p =>
      (!tipo || p.categoria === tipo) && (!embalagem || p.embalagem === embalagem)
    ).sort((a,b) => String(a.nome || "").localeCompare(String(b.nome || ""), "pt-BR"));

    filtroProduto.replaceChildren(new Option("Selecione um produto", ""));
    filtrados.forEach(p => {
      const descricao = [p.nome, p.marca, p.variante, p.embalagem, p.volume].filter(Boolean).join(" · ");
      filtroProduto.add(new Option(descricao || "Produto sem nome", p.id));
    });

    if (filtrados.some(p => p.id === anterior)) filtroProduto.value = anterior;
    else if (filtrados.length === 1) filtroProduto.value = filtrados[0].id;
    renderizarHistoricoVistorias();
  }

  filtroTipo.addEventListener("change", atualizarProdutos);
  filtroEmbalagem.addEventListener("change", atualizarProdutos);
  filtroProduto.addEventListener("change", renderizarHistoricoVistorias);
  filtroPeriodo.addEventListener("change", renderizarHistoricoVistorias);
  atualizarProdutos();
}

function renderizarHistoricoVistorias() {
  const produtoId = document.getElementById("filtro-historico-produto").value;
  const canvas = document.getElementById("grafico-historico-vistorias");
  const area = document.getElementById("area-grafico-historico-vistorias");
  const vazio = document.getElementById("sem-historico-vistorias");
  const resumo = document.getElementById("resumo-historico-vistorias");

  if (chartHistorico) {
    chartHistorico.destroy();
    chartHistorico = null;
  }

  if (!produtoId) {
    area.hidden = true;
    vazio.hidden = false;
    vazio.textContent = "Selecione um produto para visualizar suas quantidades por vistoria.";
    resumo.textContent = "Selecione os filtros e um produto para visualizar o histórico.";
    return;
  }

  const sessoesPorId = new Map(sessoesHistorico.map(s => [s.id, s]));
  const historicoDireto = movimentosHistoricoEstoque
    .filter(m => m.produtoId === produtoId)
    .map(m => ({ ...m, data:dataDoMovimento(m), quantidade:Number(m.quantidadeContada ?? m.quantidade) || 0 }))
    .filter(m => m.data)
    .sort((a,b) => a.data - b.data);
  const historicoLegado = contagensHistorico
    .filter(c => c.produtoId === produtoId && sessoesPorId.has(c.sessaoId))
    .map(c => {
      const sessao = sessoesPorId.get(c.sessaoId);
      const data = dataDoMovimento({ registradoEm: sessao.finalizadaEm || sessao.createdAt || sessao.criadaEm });
      return { ...c, sessao, data, quantidade:Number(c.quantidade)||0 };
    })
    .filter(c => c.data)
    .sort((a,b) => a.data - b.data);
  const historico = historicoDireto.length ? historicoDireto : historicoLegado;

  const periodoSelecionado = document.getElementById("filtro-historico-periodo").value;
  const diasPeriodo = periodoSelecionado === "all" ? 0 : Number(periodoSelecionado);
  if (diasPeriodo > 0) {
    const inicioPeriodo = new Date();
    inicioPeriodo.setHours(0, 0, 0, 0);
    inicioPeriodo.setDate(inicioPeriodo.getDate() - (diasPeriodo - 1));
    historico.splice(0, historico.length, ...historico.filter(c => c.data >= inicioPeriodo));
  }

  const produto = produtosHistorico.find(p => p.id === produtoId);
  const nome = produto
    ? [produto.nome, produto.marca, produto.variante, produto.embalagem, produto.volume].filter(Boolean).join(" · ")
    : (historico[0]?.produtoNome || "Produto");
  resumo.textContent = nome + " · " + historico.length + " etapa(s) salva(s) · " + (diasPeriodo > 0 ? "Últimos " + diasPeriodo + " dias" : "Todo o histórico") + ".";

  if (!historico.length) {
    area.hidden = true;
    vazio.hidden = false;
    vazio.textContent = "Nenhuma contagem encontrada para este produto no período selecionado.";
    return;
  }

  area.hidden = false;
  vazio.hidden = true;
  area.style.height = "320px";
  // Cada sessão é um ponto no tempo. Duas séries mantêm Geladeira e Parte
  // seca separadas, evitando somar ou confundir contagens de armários distintos.
  const locaisHistorico = [
    { chave:"geladeira", rotulo:"Geladeira" },
    { chave:"seco", rotulo:"Parte seca" }
  ];
  const sessoesOrdenadas = historico;
  const direto = historicoDireto.length > 0;
  chartHistorico = new Chart(canvas, {
    type: "line",
    data: {
      labels: sessoesOrdenadas.map(c => c.data.toLocaleDateString("pt-BR") + " " +
        c.data.toLocaleTimeString("pt-BR", { hour:"2-digit", minute:"2-digit" })),
      datasets: locaisHistorico
        .filter(local => direto
          ? sessoesOrdenadas.some(c => c[local.chave] !== undefined)
          : sessoesOrdenadas.some(c => (c.local === local.chave || (local.chave === "geladeira" && c.local === "Geladeira"))))
        .map(local => ({
          label:local.rotulo,
          data:sessoesOrdenadas.map(c => direto
            ? (c[local.chave] === undefined ? null : Number(c[local.chave]) || 0)
            : ((c.local === local.chave || (local.chave === "geladeira" && c.local === "Geladeira")) ? c.quantidade : null)),
          tension:0.25,
          spanGaps:false,
          pointRadius:4,
          pointHoverRadius:6
        }))
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "nearest", intersect: false },
      plugins: {
        legend: { display: true, position: "bottom" },
        tooltip: { callbacks: { label: ctx => `${ctx.dataset.label}: ${ctx.parsed.y} unidade(s)` } }
      },
      scales: {
        y: { beginAtZero: true, ticks: { precision: 0 }, title: { display: true, text: "Unidades em estoque" } },
        x: { ticks: { maxTicksLimit: 8, maxRotation: 0, minRotation: 0 } }
      }
    }
  });
}


// ---------- Gráfico de estoque para compartilhar com o gerente ----------

async function carregarEstoqueParaGrafico(estabelecimentoId) {
  const resumo = document.getElementById("resumo-grafico-estoque");
  try {
    const [produtosSnap, estoqueSnap] = await Promise.all([
      getDocs(query(collection(db, "produtos"), where("estabelecimentoId", "==", estabelecimentoId))),
      getDocs(query(collection(db, "estoque"), where("estabelecimentoId", "==", estabelecimentoId)))
    ]);
    produtosEstoqueGrafico = produtosSnap.docs.map(d => ({ id:d.id, ...d.data() }));
    saldosEstoqueGrafico = {};
    estoqueSnap.docs.forEach(d => {
      const dado = d.data();
      saldosEstoqueGrafico[dado.produtoId || d.id] = dado;
    });
    iniciarFiltrosGraficoEstoque();
    renderizarGraficoEstoqueGerente();
  } catch (erro) {
    console.error("Não foi possível carregar o estoque para o gráfico:", erro);
    resumo.textContent = "Não foi possível carregar o estoque. Verifique as permissões de leitura das coleções produtos e estoque no Firestore.";
    document.getElementById("area-grafico-estoque-gerente").hidden = true;
    document.getElementById("btn-baixar-grafico-estoque").disabled = true;
  }
}

function chaveFiltroEstoqueGrafico(produto, grupo) {
  const valor = grupo === "categoria" ? produto.categoria : produto.embalagem;
  return chaveOpcao(valor) || CHAVE_SEM_VALOR;
}

function opcoesFiltroEstoqueGrafico(grupo) {
  const campo = grupo === "categoria" ? "categoria" : "embalagem";
  const opcoes = grupo === "categoria" ? OPCOES_CATEGORIA : OPCOES_EMBALAGEM;
  const mapa = new Map();
  produtosEstoqueGrafico.filter(p => p.ativo !== false).forEach(p => {
    const chave = chaveFiltroEstoqueGrafico(p, grupo);
    if (!mapa.has(chave)) {
      mapa.set(chave, chave === CHAVE_SEM_VALOR
        ? (grupo === "categoria" ? "Sem categoria" : "Sem embalagem")
        : rotuloPadronizado(p[campo], opcoes));
    }
  });
  return [...mapa.entries()].map(([chave, rotulo]) => ({chave,rotulo})).sort((a,b) => {
    if (a.chave === CHAVE_SEM_VALOR) return 1;
    if (b.chave === CHAVE_SEM_VALOR) return -1;
    return a.rotulo.localeCompare(b.rotulo, "pt-BR", {sensitivity:"base"});
  });
}

function iniciarFiltrosGraficoEstoque() {
  ["categoria","embalagem"].forEach(grupo => {
    const container = document.getElementById(grupo === "categoria" ? "filtros-grafico-tipo" : "filtros-grafico-embalagem");
    const itens = opcoesFiltroEstoqueGrafico(grupo);
    container.innerHTML = itens.length ? itens.map(item =>
      '<button type="button" class="chip-filtro" data-grupo="' + grupo + '" data-chave="' + item.chave.replace(/&/g,"&amp;").replace(/"/g,"&quot;") + '" aria-pressed="false">' + item.rotulo.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;") + '</button>'
    ).join("") : '<span class="legenda">Nenhuma opção cadastrada.</span>';
  });

  document.getElementById("painel-grafico-estoque-gerente").addEventListener("click", event => {
    const localBtn = event.target.closest(".btn-local-grafico");
    if (localBtn) {
      localEstoqueGrafico = localBtn.dataset.local;
      document.querySelectorAll(".btn-local-grafico").forEach(btn => {
        const ativo = btn.dataset.local === localEstoqueGrafico;
        btn.classList.toggle("ativo", ativo);
        btn.setAttribute("aria-pressed", String(ativo));
      });
      renderizarGraficoEstoqueGerente();
      return;
    }

    const chip = event.target.closest(".chip-filtro[data-grupo]");
    if (!chip) return;
    const grupo = chip.dataset.grupo;
    const chave = chip.dataset.chave;
    const conjunto = filtrosEstoqueGrafico[grupo];
    if (conjunto.has(chave)) conjunto.delete(chave);
    else conjunto.add(chave);
    const ativo = conjunto.has(chave);
    chip.classList.toggle("chip-filtro--ativo", ativo);
    chip.setAttribute("aria-pressed", String(ativo));
    renderizarGraficoEstoqueGerente();
  });

  document.getElementById("btn-baixar-grafico-estoque").addEventListener("click", baixarGraficoEstoquePNG);
}

function nomeCurtoGraficoEstoque(produto, todosProdutos) {
  const marca = String(produto.marca || "").trim();
  const nome = String(produto.nome || "").trim();
  const volume = String(produto.volume || "").trim();
  const variante = String(produto.variante || "").trim();
  let principal = nome || marca || "Produto";
  if (marca && nome.toLocaleLowerCase("pt-BR").includes(marca.toLocaleLowerCase("pt-BR"))) principal = marca;
  else if (marca && nome) principal = marca + " " + nome;
  let curto = [principal, volume].filter(Boolean).join(" ");
  const iguais = todosProdutos.filter(p => {
    const outraMarca = String(p.marca || "").trim();
    const outroNome = String(p.nome || "").trim();
    let outroPrincipal = outroNome || outraMarca || "Produto";
    if (outraMarca && outroNome.toLocaleLowerCase("pt-BR").includes(outraMarca.toLocaleLowerCase("pt-BR"))) outroPrincipal = outraMarca;
    else if (outraMarca && outroNome) outroPrincipal = outraMarca + " " + outroNome;
    return [outroPrincipal, String(p.volume || "").trim()].filter(Boolean).join(" ").toLocaleLowerCase("pt-BR") === curto.toLocaleLowerCase("pt-BR");
  });
  if (iguais.length > 1 && variante) curto = [principal, variante, volume].filter(Boolean).join(" ");
  if (iguais.length > 1 && !variante) curto = [principal, nome !== principal ? nome : "", volume].filter(Boolean).join(" ");
  return curto;
}

function produtoEstaNoLocal(produto, local) {
  const locais = Array.isArray(produto.locaisEstoque) && produto.locaisEstoque.length
    ? produto.locaisEstoque
    : (produto.localEstoque ? [produto.localEstoque] : []);
  return locais.includes(local);
}

function renderizarGraficoEstoqueGerente() {
  const canvas = document.getElementById("grafico-estoque-gerente");
  const area = document.getElementById("area-grafico-estoque-gerente");
  const vazio = document.getElementById("sem-grafico-estoque-gerente");
  const resumo = document.getElementById("resumo-grafico-estoque");
  const botao = document.getElementById("btn-baixar-grafico-estoque");

  if (chartEstoqueGerente) {
    chartEstoqueGerente.destroy();
    chartEstoqueGerente = null;
  }

  const produtosAtivos = produtosEstoqueGrafico.filter(p =>
    p.ativo !== false && produtoEstaNoLocal(p, localEstoqueGrafico) &&
    ["categoria","embalagem"].every(grupo => {
      const marcados = filtrosEstoqueGrafico[grupo];
      return marcados.size === 0 || marcados.has(chaveFiltroEstoqueGrafico(p, grupo));
    })
  );

  const itens = produtosAtivos.map(p => ({
    produto:p,
    quantidade:Number((saldosEstoqueGrafico[p.id] || {})[localEstoqueGrafico]) || 0
  })).filter(i => i.quantidade > 0)
    .sort((a,b) => nomeCurtoGraficoEstoque(a.produto, produtosEstoqueGrafico).localeCompare(nomeCurtoGraficoEstoque(b.produto, produtosEstoqueGrafico), "pt-BR", {sensitivity:"base"}));

  const rotuloLocal = localEstoqueGrafico === "seco" ? "Parte seca" : "Geladeira";
  const filtrosAtivos = ["categoria","embalagem"].flatMap(grupo =>
    opcoesFiltroEstoqueGrafico(grupo).filter(item => filtrosEstoqueGrafico[grupo].has(item.chave)).map(item => item.rotulo)
  );
  resumo.textContent = rotuloLocal + " · " + itens.length + " produto(s) com saldo" +
    (filtrosAtivos.length ? " · Filtros: " + filtrosAtivos.join(", ") : " · Todos os tipos e embalagens") +
    " · Atualizado em " + new Date().toLocaleString("pt-BR");

  if (!itens.length) {
    area.hidden = true;
    vazio.hidden = false;
    botao.disabled = true;
    return;
  }

  area.hidden = false;
  vazio.hidden = true;
  botao.disabled = false;
  area.style.height = Math.max(300, itens.length * 38 + 90) + "px";

  const rotuloData = new Date().toLocaleString("pt-BR");
  chartEstoqueGerente = new Chart(canvas, {
    type:"bar",
    data:{
      labels:itens.map(i => nomeCurtoGraficoEstoque(i.produto, produtosEstoqueGrafico)),
      datasets:[{
        label:"Quantidade em estoque",
        data:itens.map(i => i.quantidade),
        borderRadius:4,
        backgroundColor:"#3478b8"
      }]
    },
    options:{
      indexAxis:"y",
      responsive:true,
      maintainAspectRatio:false,
      animation:false,
      layout:{padding:{right:28}},
      plugins:{
        legend:{display:false},
        title:{display:true,text:["ESTOQUE — " + rotuloLocal.toLocaleUpperCase("pt-BR"), rotuloData],font:{size:15}},
        tooltip:{callbacks:{label:ctx => ctx.parsed.x + " un."}}
      },
      scales:{
        x:{beginAtZero:true,ticks:{precision:0},title:{display:true,text:"Quantidade (unidades)"}},
        y:{ticks:{autoSkip:false}}
      }
    },
    plugins:[{
      id:"rotulos-quantidade-estoque",
      beforeDraw(chart) {
        const {ctx, width, height} = chart;
        ctx.save();
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      },
      afterDatasetsDraw(chart) {
        const {ctx} = chart;
        ctx.save();
        ctx.font="bold 12px Arial";
        ctx.fillStyle="#222";
        ctx.textAlign="left";
        ctx.textBaseline="middle";
        chart.getDatasetMeta(0).data.forEach((bar,index) => {
          const valor=itens[index].quantidade;
          ctx.fillText(String(valor),bar.x+6,bar.y);
        });
        ctx.restore();
      }
    }]
  });
}

function baixarGraficoEstoquePNG() {
  if (!chartEstoqueGerente) return;
  const local = localEstoqueGrafico === "seco" ? "parte-seca" : "geladeira";
  const data = new Date().toISOString().slice(0,10);
  const link = document.createElement("a");
  link.href = chartEstoqueGerente.toBase64Image("image/png", 1);
  link.download = "estoque-" + local + "-" + data + ".png";
  link.click();
}
