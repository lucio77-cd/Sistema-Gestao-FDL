import { db } from "./firebase-config.js";
import { protegerPagina } from "./auth-guard.js";
import { iniciarNavegacao } from "./nav.js";
import { calcularStatus, formatarData, formatarValorOuAviso, diasAlertaDoLote } from "./status.js";
import { mostrarToast } from "./toast.js";
import { categoriaEhPrateleira } from "./opcoes-produto.js";
import {
  collection,
  query,
  where,
  getDocs,
  addDoc,
  doc,
  writeBatch,
  increment,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

iniciarNavegacao();

function escapeHtml(valor) {
  return String(valor ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

let estabelecimentoAtual = null;
let produtosCache = {};
// Produtos que já têm contagem na aba Estoque (só esses sofrem o desconto
// quando um lote é marcado como "Vencido").
let produtosComEstoque = new Set();
let saldosEstoquePorProduto = new Map();
// { loteId: { input, valorOriginal, produtoId, produtoNome, precoCusto, local, dataVencimento, acaoZero, quantidadeParaAcao } }
let controlesQuantidade = {};

// Lote que veio na URL (?lote=ID, vindo do Dashboard) — tratado uma única vez,
// na primeira carga da lista.
let loteAlvoPendente = new URLSearchParams(window.location.search).get("lote");

function campoEstoqueDoLocal(local) {
  return local === "Geladeira" ? "geladeira" : "seco";
}

async function carregarProdutosComEstoque() {
  const snap = await getDocs(
    query(collection(db, "estoque"), where("estabelecimentoId", "==", estabelecimentoAtual.id))
  );
  produtosComEstoque = new Set(snap.docs.map((d) => d.id));
  saldosEstoquePorProduto = new Map(snap.docs.map((d) => {
    const dados = d.data();
    return [d.id, {
      geladeira: Number(dados.geladeira) || 0,
      seco: Number(dados.seco) || 0,
    }];
  }));
}

// ---------- Ordenação da lista ----------
// Só REORDENA os cartões que já estão na tela (sem recarregar do banco), para
// não perder quantidades que você mexeu e ainda não salvou.

const CHAVE_ORDEM = "vistoria:ordenacao";
const seletorOrdem = document.getElementById("ordenar-por");

try {
  const salvo = localStorage.getItem(CHAVE_ORDEM);
  if (salvo && [...seletorOrdem.options].some((o) => o.value === salvo)) seletorOrdem.value = salvo;
} catch (e) {
  /* sem localStorage: segue com a ordenação padrão */
}

function compararNomes(a, b) {
  return a.localeCompare(b, "pt-BR", { sensitivity: "base" });
}

function aplicarOrdenacao() {
  const modo = seletorOrdem.value;
  const container = document.getElementById("lista-lotes-vistoria");
  const linhas = [...container.querySelectorAll(".lote[data-lote-id]")];

  linhas.sort((linhaA, linhaB) => {
    const a = controlesQuantidade[linhaA.dataset.loteId];
    const b = controlesQuantidade[linhaB.dataset.loteId];
    const porNome = compararNomes(a.produtoNome, b.produtoNome);
    const porData = (a.dataVencimento || "9999-12-31").localeCompare(b.dataVencimento || "9999-12-31");

    if (modo === "alfabetica") return porNome || porData;
    if (modo === "quantidade-asc") return Number(a.input.value) - Number(b.input.value) || porNome;
    if (modo === "quantidade-desc") return Number(b.input.value) - Number(a.input.value) || porNome;
    return porData || porNome; // "data": sem validade fica no fim
  });

  linhas.forEach((linha) => container.appendChild(linha));
}

seletorOrdem.addEventListener("change", () => {
  try {
    localStorage.setItem(CHAVE_ORDEM, seletorOrdem.value);
  } catch (e) {
    /* ignora */
  }
  aplicarOrdenacao();
});

// ---------- Destaque do lote vindo do Dashboard ----------

function destacarLoteDaUrl() {
  if (!loteAlvoPendente) return;
  const alvo = loteAlvoPendente;
  loteAlvoPendente = null;

  // Limpa o parâmetro da URL para um refresh não repetir o destaque.
  window.history.replaceState({}, "", window.location.pathname);

  const linha = document.querySelector(`.lote[data-lote-id="${CSS.escape(alvo)}"]`);
  if (!linha) {
    mostrarToast("Esse lote não está mais na lista (já foi vendido, vencido ou excluído).", "erro");
    return;
  }

  linha.scrollIntoView({ behavior: "smooth", block: "center" });
  linha.classList.add("lote--destaque");
  setTimeout(() => linha.classList.remove("lote--destaque"), 3200);
}

protegerPagina(async ({ estabelecimento }) => {
  estabelecimentoAtual = estabelecimento;
  document.getElementById("nome-estabelecimento").textContent = estabelecimento.nome;
  await carregarProdutos();
  try {
    await carregarProdutosComEstoque();
  } catch (erro) {
    // Sem a regra de "estoque" publicada, a vistoria continua funcionando —
    // só não desconta o estoque ao marcar "Vencido".
    console.error("Não foi possível ler o estoque:", erro);
  }
  await carregarLotes();
});

// ---------- Alternância de seção principal (Atualizar / Adicionar / Saídas) ----------

const segAtualizar = document.getElementById("seg-atualizar");
const segAdicionar = document.getElementById("seg-adicionar");
const segSaidas = document.getElementById("seg-saidas");
const secaoAtualizar = document.getElementById("secao-atualizar");
const secaoAdicionar = document.getElementById("secao-adicionar");
const secaoSaidas = document.getElementById("secao-saidas");

function mostrarSecao(nome) {
  secaoAtualizar.hidden = nome !== "atualizar";
  secaoAdicionar.hidden = nome !== "adicionar";
  secaoSaidas.hidden = nome !== "saidas";

  segAtualizar.classList.toggle("ativo", nome === "atualizar");
  segAtualizar.setAttribute("aria-selected", String(nome === "atualizar"));
  segAdicionar.classList.toggle("ativo", nome === "adicionar");
  segAdicionar.setAttribute("aria-selected", String(nome === "adicionar"));
  segSaidas.classList.toggle("ativo", nome === "saidas");
  segSaidas.setAttribute("aria-selected", String(nome === "saidas"));

  if (nome === "saidas") mostrarSubSecaoSaida("vendidos");
}

segAtualizar.addEventListener("click", () => mostrarSecao("atualizar"));
segAdicionar.addEventListener("click", () => mostrarSecao("adicionar"));
segSaidas.addEventListener("click", () => mostrarSecao("saidas"));

function irParaCadastroDeProduto() {
  mostrarSecao("adicionar");
  const campo = document.getElementById("np-nome");
  campo.scrollIntoView({ behavior: "smooth", block: "center" });
  campo.focus();
}

// ---------- Sub-abas dentro de Saídas (Vendidos / Vencidos) ----------
// "excluidos" e "perdas" viraram uma coleção só ("saidas"), com o campo
// "motivo" distinguindo o caso — mais simples de manter do que duas
// coleções quase idênticas.

const segVendidos = document.getElementById("seg-vendidos");
const segVencidos = document.getElementById("seg-vencidos");
const secaoVendidos = document.getElementById("secao-vendidos");
const secaoVencidos = document.getElementById("secao-vencidos");

function mostrarSubSecaoSaida(nome) {
  secaoVendidos.hidden = nome !== "vendidos";
  secaoVencidos.hidden = nome !== "vencidos";
  segVendidos.classList.toggle("ativo", nome === "vendidos");
  segVendidos.setAttribute("aria-selected", String(nome === "vendidos"));
  segVencidos.classList.toggle("ativo", nome === "vencidos");
  segVencidos.setAttribute("aria-selected", String(nome === "vencidos"));

  if (nome === "vendidos") carregarSaidas("vendido");
  else carregarSaidas("vencido");
}

segVendidos.addEventListener("click", () => mostrarSubSecaoSaida("vendidos"));
segVencidos.addEventListener("click", () => mostrarSubSecaoSaida("vencidos"));

// ---------- Carregamento de produtos e lotes ----------

async function carregarProdutos() {
  const snap = await getDocs(
    query(collection(db, "produtos"), where("estabelecimentoId", "==", estabelecimentoAtual.id))
  );
  produtosCache = {};
  const select = document.getElementById("produto");
  select.innerHTML = '<option value="">Selecione…</option>';
  snap.forEach((d) => {
    produtosCache[d.id] = { id: d.id, ...d.data() };
    // Produtos da prateleira têm a própria tela (Validades); fora desta lista.
    if (categoriaEhPrateleira(d.data())) return;
    const opt = document.createElement("option");
    opt.value = d.id;
    opt.textContent = d.data().nome;
    select.appendChild(opt);
  });
}

async function carregarLotes() {
  const container = document.getElementById("lista-lotes-vistoria");
  const snap = await getDocs(
    query(collection(db, "lotes"), where("estabelecimentoId", "==", estabelecimentoAtual.id))
  );

  controlesQuantidade = {};

  // Lotes importados ou encerrados permanecem preservados no Firestore,
  // mas não reaparecem como estoque ativo na vistoria.
  const lotes = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((l) => !l.importadoParaEstoque && !l.encerrado && Number(l.quantidade) > 0)
    .sort((a, b) => (a.dataVencimento || "9999-12-31").localeCompare(b.dataVencimento || "9999-12-31"));

  if (!lotes.length) {
    container.innerHTML = `
      <div class="estado-vazio">
        <p>Nenhum lote ativo cadastrado. Comece cadastrando um produto ou registrando uma entrada.</p>
        <button type="button" class="btn" id="btn-primeiro-produto">Cadastrar primeiro produto</button>
      </div>
    `;
    document.getElementById("btn-primeiro-produto").addEventListener("click", irParaCadastroDeProduto);
    return;
  }

  const diasAlertaPadrao = estabelecimentoAtual.diasAlertaPadrao ?? 3;
  container.innerHTML = "";

  // Migração silenciosa: lotes criados antes desta versão não têm o nome do
  // produto gravado no próprio lote — necessário pra tela da gerente ler
  // sem depender da coleção "produtos".
  const lotesMigrar = [];

  lotes.forEach((l) => {
    const produto = produtosCache[l.produtoId];
    if (produto && (l.produtoNome === undefined || l.precoCusto === undefined)) {
      l.produtoNome = produto.nome;
      l.precoCusto = produto.precoCusto ?? 0;
      if (l.diasAlerta === undefined) l.diasAlerta = produto.diasAlerta ?? null;
      lotesMigrar.push({ id: l.id, dados: {
        produtoNome: produto.nome,
        precoCusto: produto.precoCusto ?? 0,
        diasAlerta: produto.diasAlerta ?? null,
      }});
    }
  });

  try {
    for (let i = 0; i < lotesMigrar.length; i += 400) {
      const batchMigracao = writeBatch(db);
      lotesMigrar.slice(i, i + 400).forEach(lote => {
        batchMigracao.update(doc(db, "lotes", lote.id), lote.dados);
      });
      await batchMigracao.commit();
    }
  } catch (erro) {
    // A migração é auxiliar: uma falha não pode impedir a vistoria de aparecer.
    console.error("Migração de lotes falhou; a lista continuará disponível:", erro);
    mostrarToast("Alguns dados antigos dos lotes não puderam ser atualizados agora.", "erro");
  }

  lotes.forEach((l) => {
    const produto = produtosCache[l.produtoId] || { nome: l.produtoNome || "(produto removido)" };
    const diasAlerta = diasAlertaDoLote(l, produto, diasAlertaPadrao);
    const { status } = calcularStatus(l.dataVencimento, diasAlerta, l.promocaoAtiva);

    const div = document.createElement("div");
    div.className = `lote lote--${status}`;
    div.dataset.loteId = l.id;
    div.innerHTML = `
      <div class="lote-info">
        <div class="lote-produto">${escapeHtml(produto.nome)}</div>
        <div class="lote-meta">${escapeHtml(l.local || "—")} · ${l.dataVencimento ? `vence em ${escapeHtml(formatarData(l.dataVencimento))}` : "sem validade cadastrada"}</div>
        <div class="lote-acao-zero">
          <button type="button" class="btn-texto btn-acao-zero" data-acao="vendido">Vendido</button>
          <button type="button" class="btn-texto btn-acao-zero" data-acao="vencido">Vencido</button>
          <button type="button" class="btn-texto btn-acao-zero" data-acao="excluir">Excluir</button>
        </div>
        <div class="lote-acao-resumo legenda" hidden></div>
      </div>
      <div class="stepper" data-lote-id="${escapeHtml(l.id)}">
        <button type="button" class="btn-menos" aria-label="Diminuir quantidade de ${escapeHtml(produto.nome)}">−</button>
        <input type="number" min="0" value="${l.quantidade}" inputmode="numeric" aria-label="Quantidade de ${escapeHtml(produto.nome)}" />
        <button type="button" class="btn-mais" aria-label="Aumentar quantidade de ${escapeHtml(produto.nome)}">+</button>
      </div>
    `;
    container.appendChild(div);

    const stepper = div.querySelector(".stepper");
    const input = stepper.querySelector("input");
    const areaAcaoZero = div.querySelector(".lote-acao-zero");
    const resumoAcao = div.querySelector(".lote-acao-resumo");

    controlesQuantidade[l.id] = {
      input,
      valorOriginal: Number(l.quantidade),
      produtoId: l.produtoId,
      produtoNome: produto.nome,
      precoCusto: Number(l.precoCusto ?? produto.precoCusto ?? 0),
      local: l.local || "",
      dataVencimento: l.dataVencimento,
      acaoZero: null,
      quantidadeParaAcao: null,
    };

    // Só reflete visualmente o destaque de "alterado" — nunca mexe na ação
    // escolhida. Separado de propósito do clique nos botões abaixo.
    function atualizarClasseAlterado() {
      const valor = Number(input.value);
      const alterou = valor !== controlesQuantidade[l.id].valorOriginal || !!controlesQuantidade[l.id].acaoZero;
      stepper.classList.toggle("alterado", alterou);
    }

    // Texto que deixa claro, no próprio cartão, o que vai acontecer ao salvar:
    // quantas unidades saem e quantas continuam no estoque.
    function atualizarResumoAcao() {
      const c = controlesQuantidade[l.id];
      if (!c.acaoZero) {
        resumoAcao.hidden = true;
        resumoAcao.textContent = "";
        return;
      }
      if (c.acaoZero === "excluir") {
        resumoAcao.textContent = "Excluir: o lote inteiro será apagado, sem histórico.";
      } else {
        const rotulo = c.acaoZero === "vencido" ? "Vencido" : "Vendido";
        const resto = c.valorOriginal - c.quantidadeParaAcao;
        resumoAcao.textContent =
          `${rotulo}: ${c.quantidadeParaAcao} un.` +
          (resto > 0 ? ` · ${resto} continuam no estoque` : " · lote encerrado");
      }
      resumoAcao.hidden = false;
    }

    // Mexer no stepper manualmente depois de escolher uma ação cancela a
    // escolha — evita salvar uma ação antiga com uma quantidade que o
    // usuário decidiu digitar por cima.
    function limparAcaoEscolhida() {
      controlesQuantidade[l.id].acaoZero = null;
      controlesQuantidade[l.id].quantidadeParaAcao = null;
      areaAcaoZero.querySelectorAll(".btn-acao-zero").forEach((b) => b.classList.remove("selecionado"));
      atualizarResumoAcao();
    }

    stepper.querySelector(".btn-menos").addEventListener("click", () => {
      input.value = Math.max(0, Number(input.value) - 1);
      limparAcaoEscolhida();
      atualizarClasseAlterado();
    });
    stepper.querySelector(".btn-mais").addEventListener("click", () => {
      input.value = Number(input.value) + 1;
      limparAcaoEscolhida();
      atualizarClasseAlterado();
    });
    input.addEventListener("input", () => {
      if (Number(input.value) < 0) input.value = 0;
      limparAcaoEscolhida();
      atualizarClasseAlterado();
    });

    // "Vendido"/"Vencido"/"Excluir" funcionam na quantidade que estiver no campo NESTE
    // momento (não exigem zerar primeiro): guardamos essa quantidade e
    // zeramos o campo. Só essa quantidade sai do estoque ativo; o que sobrar
    // do lote continua cadastrado. Se o campo estiver em 0 (alguém zerou à
    // mão), a ação vale para o lote inteiro.
    areaAcaoZero.querySelectorAll(".btn-acao-zero").forEach((btn) => {
      btn.addEventListener("click", () => {
        // Se uma ação já foi escolhida, o campo está em 0: trocar de ação
        // (ex.: Vendido → Vencido) mantém a quantidade guardada no primeiro clique.
        const quantidadeNoMomento = controlesQuantidade[l.id].acaoZero
          ? controlesQuantidade[l.id].quantidadeParaAcao
          : Math.min(Number(input.value) || controlesQuantidade[l.id].valorOriginal, controlesQuantidade[l.id].valorOriginal);
        controlesQuantidade[l.id].acaoZero = btn.dataset.acao;
        controlesQuantidade[l.id].quantidadeParaAcao = quantidadeNoMomento;
        input.value = 0;

        areaAcaoZero.querySelectorAll(".btn-acao-zero").forEach((b) => b.classList.remove("selecionado"));
        btn.classList.add("selecionado");
        atualizarResumoAcao();
        atualizarClasseAlterado();
      });
    });

    atualizarClasseAlterado();
  });

  aplicarOrdenacao();
  destacarLoteDaUrl();
}

// ---------- Lista de saídas (Vendidos / Vencidos) ----------

async function carregarSaidas(motivo) {
  const containerId = motivo === "vendido" ? "lista-vendidos" : "lista-vencidos";
  const container = document.getElementById(containerId);
  container.innerHTML = '<p class="mensagem-vazio">Carregando…</p>';

  let snap;
  try {
    snap = await getDocs(
      query(
        collection(db, "saidas"),
        where("estabelecimentoId", "==", estabelecimentoAtual.id),
        where("motivo", "==", motivo)
      )
    );
  } catch (erro) {
    console.error("Falha ao carregar saídas:", erro);
    container.innerHTML =
      '<p class="mensagem-vazio">Não foi possível carregar. Confirme se as regras do Firestore foram publicadas (coleção "saidas") e tente de novo.</p>';
    return;
  }

  const itens = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => {
      const dataA = a.registradoEm?.toDate ? a.registradoEm.toDate() : new Date(0);
      const dataB = b.registradoEm?.toDate ? b.registradoEm.toDate() : new Date(0);
      return dataB - dataA;
    });

  if (motivo === "vencido") {
    const total = itens.reduce((soma, it) => soma + (Number(it.valor) || 0), 0);
    document.getElementById("total-vencido").textContent = `R$ ${total.toFixed(2)}`;
  }

  container.innerHTML = "";

  if (itens.length === 0) {
    container.innerHTML = `<p class="mensagem-vazio">Nenhum item ${motivo === "vendido" ? "vendido" : "vencido"} registrado ainda.</p>`;
    return;
  }

  itens.forEach((item) => {
    const data = item.registradoEm?.toDate ? item.registradoEm.toDate() : null;
    const dataTexto = data ? data.toLocaleDateString("pt-BR") : "—";

    const div = document.createElement("div");
    div.className = `lote lote--${motivo === "vencido" ? "vencido" : "excluido"}`;
    div.innerHTML = `
      <div class="lote-info">
        <div class="lote-produto">${escapeHtml(item.produtoNome)}</div>
        <div class="lote-meta">${escapeHtml(item.local || "—")} · ${Number(item.quantidade) || 0} un. · ${item.dataVencimentoOriginal ? `vencia em ${escapeHtml(formatarData(item.dataVencimentoOriginal))}` : "sem validade cadastrada"}</div>
      </div>
      <div class="lote-dados">
        ${motivo === "vencido" ? `<div class="lote-dias lote-dias--vencido">${formatarValorOuAviso(item.quantidade, item.precoCusto)}</div>` : ""}
        <div class="lote-valor">Registrado em ${dataTexto}</div>
      </div>
    `;
    container.appendChild(div);
  });
}

// ---------- Salvar vistoria (escrita em grupos + histórico) ----------

/**
 * Decide, para um lote alterado, o que acontece ao salvar:
 *  - excluir: apaga o lote inteiro, sem saída;
 *  - vendido/vencido (botão): só a quantidade escolhida sai; o resto continua;
 *  - diminuiu pelo stepper sem escolher motivo: a diferença vira saída "vendido"
 *    (nunca some sem registro);
 *  - aumentou ou ficou igual: só ajusta a quantidade.
 */
function planejarItem(c, quantidadeNova) {
  if (c.acaoZero === "excluir") {
    return { acao: "excluir", qtdAcao: c.valorOriginal, restante: 0, origem: "vistoria" };
  }
  if (c.acaoZero === "vendido" || c.acaoZero === "vencido") {
    const qtdAcao = Math.min(c.quantidadeParaAcao, c.valorOriginal);
    return { acao: c.acaoZero, qtdAcao, restante: c.valorOriginal - qtdAcao, origem: "vistoria" };
  }
  if (quantidadeNova < c.valorOriginal) {
    return {
      acao: "vendido",
      qtdAcao: c.valorOriginal - quantidadeNova,
      restante: quantidadeNova,
      origem: "vistoria-ajuste",
    };
  }
  return { acao: null, qtdAcao: 0, restante: quantidadeNova, origem: "vistoria" };
}

document.getElementById("btn-salvar-vistoria").addEventListener("click", async () => {
  const botao = document.getElementById("btn-salvar-vistoria");

  // Um lote entra no salvamento se: (a) uma ação foi escolhida (Vendido,
  // Vencido ou Excluir), não importa em que quantidade estava quando clicou;
  // ou (b) a quantidade foi mesmo alterada pelo stepper, sem ação nenhuma.
  const alterados = Object.entries(controlesQuantidade).filter(([, c]) => {
    if (c.acaoZero) return true;
    return Number(c.input.value) !== c.valorOriginal;
  });

  if (alterados.length === 0) {
    mostrarToast("Nenhuma quantidade foi alterada.", "ok");
    return;
  }

  // Só bloqueia quando alguém zera pelo stepper (− manual) sem clicar em
  // nenhum dos botões — aí sim falta dizer o que houve. Quem usou um
  // dos botões já resolveu isso, em qualquer quantidade.
  const prontos = [];
  const pendentes = [];
  alterados.forEach(([loteId, c]) => {
    const quantidadeNova = Number(c.input.value);
    if (quantidadeNova === 0 && !c.acaoZero) {
      pendentes.push(c.produtoNome);
    } else {
      prontos.push([loteId, c, quantidadeNova]);
    }
  });

  if (pendentes.length > 0) {
    mostrarToast(`Defina se os itens zerados foram vendidos, venceram ou devem ser excluídos. Nenhuma alteração foi salva. Itens: ${pendentes.join(", ")}.`, "erro");
    return;
  }
  if (prontos.length === 0) {
    mostrarToast("Nenhuma alteração válida para salvar.", "erro");
    return;
  }
  const quantidadeInvalida = prontos.find(([, c, quantidadeNova]) =>
    !Number.isInteger(quantidadeNova) || quantidadeNova < 0 ||
    (["vendido", "vencido"].includes(c.acaoZero) && (!Number.isInteger(c.quantidadeParaAcao) || c.quantidadeParaAcao <= 0))
  );
  if (quantidadeInvalida) {
    mostrarToast(`Quantidade inválida para ${quantidadeInvalida[1].produtoNome}. Use um inteiro maior ou igual a zero; ações de venda/vencimento exigem quantidade maior que zero.`, "erro");
    return;
  }

  const planos = prontos.map(([loteId, c, quantidadeNova]) => [loteId, c, quantidadeNova, planejarItem(c, quantidadeNova)]);

  const writesEstimados = 2 + planos.reduce((total, [, c, , plano]) =>
    total + 1 + (["vendido", "vencido"].includes(plano.acao) ? 1 + (produtosComEstoque.has(c.produtoId) ? 2 : 0) : 0), 0
  );
  if (writesEstimados > 450) {
    mostrarToast(`Esta vistoria exige ${writesEstimados} gravações e ultrapassa o limite seguro de 450 por operação. Salve em grupos menores de produtos.`, "erro");
    return;
  }

  // Quantidade que diminuiu sem motivo escolhido: avisa que será registrada
  // como venda, para quem perdeu por vencimento poder voltar e marcar "Vencido".
  const reducoesSemMotivo = planos.filter(([, , , plano]) => plano.origem === "vistoria-ajuste");
  if (reducoesSemMotivo.length > 0) {
    const linhas = reducoesSemMotivo
      .map(([, c, , plano]) => `• ${c.produtoNome}: −${plano.qtdAcao}`)
      .join("\n");
    const confirmouReducao = window.confirm(
      `Estas quantidades diminuíram sem você escolher o motivo:\n\n${linhas}\n\nElas serão registradas como VENDIDO. Se algum item venceu, toque em Cancelar e use o botão "Vencido" no cartão dele.\n\nContinuar?`
    );
    if (!confirmouReducao) return;
  }

  // "Excluir" apaga o lote sem deixar histórico (serve para cadastro errado,
  // duplicado etc.) — por isso pede confirmação antes de salvar.
  const aExcluir = planos.filter(([, , , plano]) => plano.acao === "excluir").map(([, c]) => c.produtoNome);
  if (aExcluir.length > 0) {
    const confirmou = window.confirm(
      `Excluir sem deixar histórico: ${aExcluir.join(", ")}.\n\nIsso não aparece em Vendidos nem em Vencidos e não pode ser desfeito. Continuar?`
    );
    if (!confirmou) return;
  }

  botao.disabled = true;
  const textoOriginal = botao.textContent;
  botao.textContent = "Salvando…";

  // Quantos grupos de gravação já foram confirmados pelo Firestore. Se algo
  // falhar depois do primeiro, parte da vistoria já foi salva e a lista
  // precisa ser recarregada antes de tentar de novo (senão as saídas dos
  // lotes já gravados seriam registradas duas vezes).
  let gruposConfirmados = 0;

  try {
    // Recarrega os saldos imediatamente antes da operação. A regra do
    // Firestore também valida o saldo final para impedir valores negativos
    // em caso de concorrência entre duas telas.
    await carregarProdutosComEstoque();

    const saidasPorProdutoLocal = new Map();
    planos.forEach(([, c, , plano]) => {
      if (!["vendido", "vencido"].includes(plano.acao)) return;
      if (!produtosComEstoque.has(c.produtoId)) return;
      const campo = campoEstoqueDoLocal(c.local);
      const chave = c.produtoId + "|" + campo;
      saidasPorProdutoLocal.set(chave, (saidasPorProdutoLocal.get(chave) || 0) + plano.qtdAcao);
    });

    // O saldo consolidado (estoque) e os lotes podem divergir depois de uma
    // contagem física. Dar baixa em um lote vendido/vencido nunca deve ser
    // bloqueado por isso: a baixa do lote e a saída são sempre registradas, e o
    // saldo consolidado é reduzido só até o que existe (nunca fica negativo).
    const saldoRestante = new Map();
    for (const chave of saidasPorProdutoLocal.keys()) {
      const separador = chave.lastIndexOf("|");
      const produtoId = chave.slice(0, separador);
      const campo = chave.slice(separador + 1);
      saldoRestante.set(chave, saldosEstoquePorProduto.get(produtoId)?.[campo] || 0);
    }

    // As regras consultam estabelecimento + produto de cada escrita, e o
    // Firestore aceita no máximo 20 documentos consultados por lote. Por isso
    // o lote é fechado a cada MAX_PRODUTOS_POR_LOTE produtos diferentes.
    const MAX_PRODUTOS_POR_LOTE = 15;
    let batch = writeBatch(db);
    let produtosNoLote = new Set();
    const itensHistorico = [];

    for (const [loteId, c, quantidadeNova, plano] of planos) {
      if (!produtosNoLote.has(c.produtoId) && produtosNoLote.size >= MAX_PRODUTOS_POR_LOTE) {
        await batch.commit();
        gruposConfirmados++;
        batch = writeBatch(db);
        produtosNoLote = new Set();
      }
      produtosNoLote.add(c.produtoId);
      const loteRef = doc(db, "lotes", loteId);

      if (plano.acao === "excluir") {
        // Exclusão lógica: preserva o documento e evita depender de delete
        // físico, que é deliberadamente bloqueado pelas regras do Firestore.
        batch.update(loteRef, {
          quantidade: 0,
          encerrado: true,
          motivoEncerramento: "excluido",
          encerradoEm: serverTimestamp(),
        });
      } else if (plano.acao === "vendido" || plano.acao === "vencido") {
        if (plano.restante > 0) {
          // Baixa parcial: só a quantidade da ação sai; o restante do lote
          // continua ativo (antes o lote inteiro era encerrado).
          batch.update(loteRef, { quantidade: plano.restante });
        } else {
          // Encerra o lote sem apagar sua trilha histórica.
          batch.update(loteRef, {
            quantidade: 0,
            encerrado: true,
            motivoEncerramento: plano.acao,
            encerradoEm: serverTimestamp(),
          });
        }
        const refSaida = doc(collection(db, "saidas"));
        batch.set(refSaida, {
          estabelecimentoId: estabelecimentoAtual.id,
          produtoId: c.produtoId,
          produtoNome: c.produtoNome,
          motivo: plano.acao,
          quantidade: plano.qtdAcao,
          precoCusto: c.precoCusto,
          valor: plano.qtdAcao * c.precoCusto,
          local: c.local,
          dataVencimentoOriginal: c.dataVencimento ?? null,
          origem: plano.origem,
          registradoEm: serverTimestamp(),
        });

        // Saídas manuais também atualizam o saldo consolidado quando ele
        // existe. O Caixa usa o mesmo livro de movimentos para vendas.
        if (plano.qtdAcao > 0 && produtosComEstoque.has(c.produtoId)) {
          const campo = campoEstoqueDoLocal(c.local);
          const chaveSaldo = c.produtoId + "|" + campo;
          const disponivel = saldoRestante.get(chaveSaldo) || 0;
          const baixaEstoque = Math.min(plano.qtdAcao, disponivel);
          saldoRestante.set(chaveSaldo, disponivel - baixaEstoque);
          if (baixaEstoque > 0) {
            batch.set(
              doc(db, "estoque", c.produtoId),
              { [campo]: increment(-baixaEstoque), atualizadoEm: serverTimestamp() },
              { merge: true }
            );
            batch.set(doc(collection(db, "movimentosEstoque")), {
              estabelecimentoId: estabelecimentoAtual.id,
              produtoId: c.produtoId,
              produtoNome: c.produtoNome,
              local: campo,
              tipo: plano.acao === "vencido" ? "vencido" : "venda",
              delta: -baixaEstoque,
              origem: "vistoria",
              registradoEm: serverTimestamp(),
            });
          }
        }
      } else {
        batch.update(loteRef, { quantidade: quantidadeNova });
      }

      itensHistorico.push({
        loteId,
        produtoId: c.produtoId,
        quantidadeAnterior: c.valorOriginal,
        quantidadeNova: plano.restante,
        quantidadeAcao: plano.qtdAcao,
        acao: plano.acao || "ajuste",
      });
    }

    const refVistoria = doc(collection(db, "vistorias"));
    batch.set(refVistoria, {
      estabelecimentoId: estabelecimentoAtual.id,
      data: serverTimestamp(),
      itens: itensHistorico,
    });

    batch.update(doc(db, "estabelecimentos", estabelecimentoAtual.id), {
      ultimaVistoria: serverTimestamp(),
    });

    await batch.commit();
    gruposConfirmados++;

    mostrarToast("Vistoria salva com sucesso.", "ok");

    await carregarLotes();
  } catch (erro) {
    console.error(erro);
    if (gruposConfirmados > 0) {
      // Parte já foi gravada: recarrega a lista para refletir o que existe
      // de verdade e evitar saídas duplicadas ao tentar de novo.
      try {
        await carregarProdutosComEstoque();
        await carregarLotes();
      } catch (erroRecarga) {
        console.error("Não foi possível recarregar após falha parcial:", erroRecarga);
      }
      mostrarToast("A vistoria foi salva só em parte. A lista foi recarregada: confira o que ainda falta e salve de novo.", "erro");
    } else {
      mostrarToast(erro.message || "Não salvou — verifique a conexão e tente de novo.", "erro");
    }
  } finally {
    botao.disabled = false;
    botao.textContent = textoOriginal;
  }
});

// ---------- Cadastro de produto ----------

document.getElementById("btn-salvar-produto").addEventListener("click", async () => {
  const nomeInput = document.getElementById("np-nome");
  const nome = nomeInput.value.trim();
  if (!nome) {
    nomeInput.focus();
    return;
  }

  const dados = {
    estabelecimentoId: estabelecimentoAtual.id,
    nome,
    categoria: document.getElementById("np-categoria").value.trim(),
    precoCusto: Number(document.getElementById("np-custo").value) || 0,
    precoVenda: Number(document.getElementById("np-venda").value) || 0,
  };
  const diasAlerta = document.getElementById("np-dias-alerta").value;
  if (diasAlerta !== "") dados.diasAlerta = Number(diasAlerta);

  try {
    await addDoc(collection(db, "produtos"), dados);
    document.getElementById("np-nome").value = "";
    document.getElementById("np-categoria").value = "";
    document.getElementById("np-custo").value = "";
    document.getElementById("np-venda").value = "";
    document.getElementById("np-dias-alerta").value = "";
    await carregarProdutos();
    mostrarToast(`Produto "${nome}" cadastrado.`, "ok");
  } catch (erro) {
    console.error(erro);
    mostrarToast("Não foi possível salvar o produto.", "erro");
  }
});

// ---------- Cadastro de lote ----------
// O nome do produto e o preço de custo são gravados também no próprio lote
// (denormalizado). Isso é o que permite a página da gerente (sem login) ler
// os lotes sem precisar consultar a coleção "produtos" — que fica restrita
// por conter preço de custo/venda.

document.getElementById("form-novo-lote").addEventListener("submit", async (e) => {
  e.preventDefault();
  const erro = document.getElementById("erro-lote");
  erro.hidden = true;

  const produtoId = document.getElementById("produto").value;
  const produto = produtosCache[produtoId];
  if (!produtoId || !produto) {
    erro.textContent = "Selecione um produto.";
    erro.hidden = false;
    return;
  }

  // Quantidade 0 (ou vazia) criaria um lote que some da lista na hora,
  // porque lote sem quantidade não conta como estoque ativo.
  const quantidade = Number(document.getElementById("quantidade").value);
  if (!Number.isInteger(quantidade) || quantidade < 1) {
    erro.textContent = "Informe a quantidade (número inteiro, mínimo 1).";
    erro.hidden = false;
    return;
  }

  try {
    await addDoc(collection(db, "lotes"), {
      estabelecimentoId: estabelecimentoAtual.id,
      produtoId,
      produtoNome: produto.nome,
      precoCusto: produto.precoCusto ?? 0,
      diasAlerta: produto.diasAlerta ?? null,
      quantidade,
      local: document.getElementById("local").value,
      dataVencimento: document.getElementById("vencimento").value || null,
      promocaoAtiva: false,
      precoPromocional: null,
    });

    e.target.reset();
    mostrarToast("Lote adicionado.", "ok");
    await carregarLotes();
    mostrarSecao("atualizar");
  } catch (err) {
    console.error(err);
    erro.textContent = "Não foi possível salvar o lote. Tente novamente.";
    erro.hidden = false;
  }
});
