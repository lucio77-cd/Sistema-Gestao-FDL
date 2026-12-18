import { db } from "./firebase-config.js";
import { protegerPagina } from "./auth-guard.js";
import { iniciarNavegacao } from "./nav.js";
import { mostrarToast } from "./toast.js";
import { calcularStatus, formatarDiasRestantes, seloHtml, escapeHtml, diasAlertaDoLote } from "./status.js";
import { ehProdutoDePrateleira, CATEGORIA_PRATELEIRA, chaveOpcao } from "./opcoes-produto.js";
import {
  collection, query, where, getDocs, addDoc, doc, updateDoc, deleteDoc, writeBatch, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

iniciarNavegacao();

const $ = id => document.getElementById(id);
const form = $("form-doce");
const lista = $("doces-lista");
const seletorProduto = $("doce-produto");
let estabelecimentoAtual = null;
let produtos = [];
let registros = [];
let editandoId = null;
let salvando = false;

protegerPagina(async ({ estabelecimento }) => {
  estabelecimentoAtual = estabelecimento;
  $("nome-estabelecimento").textContent = estabelecimento.nome;
  await Promise.all([carregarProdutos(), carregarRegistros()]);
  // Os produtos podem terminar de carregar depois dos lotes; redesenha para
  // que a antecedência de alerta de cada produto seja respeitada.
  if (registros.length) renderizar();
});

function dataPt(data) {
  if (!data) return "—";
  const [ano, mes, dia] = data.split("-");
  return `${dia}/${mes}/${ano}`;
}

function diasAlerta() {
  return Number(estabelecimentoAtual?.diasAlertaPadrao ?? 3);
}

// Mesma ordem das demais telas: alerta do lote, depois do produto, depois o
// padrão do estabelecimento — assim o mesmo produto não aparece "atenção"
// numa tela e "normal" em outra.
function statusDo(registro) {
  const produto = produtos.find(p => p.id === registro.produtoId);
  const dias = diasAlertaDoLote(registro, produto, diasAlerta());
  return calcularStatus(registro.dataVencimento, Number(dias), false);
}

function descricaoProduto(produto) {
  return [produto.marca, produto.variante, produto.embalagem, produto.volume]
    .filter(Boolean).join(" · ");
}

async function carregarProdutos() {
  seletorProduto.innerHTML = '<option value="">Carregando produtos…</option>';
  try {
    const snap = await getDocs(query(
      collection(db, "produtos"),
      where("estabelecimentoId", "==", estabelecimentoAtual.id)
    ));
    produtos = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(p => p.ativo !== false)
      .sort((a, b) => String(a.nome || "").localeCompare(String(b.nome || ""), "pt-BR", { sensitivity: "base" }));
    renderizarOpcoesProdutos();
  } catch (erro) {
    console.error("Falha ao carregar catálogo para validade:", erro);
    seletorProduto.innerHTML = '<option value="">Não foi possível carregar os produtos</option>';
    mostrarToast("Não foi possível carregar o cadastro de Produtos.", "erro");
  }
}

function renderizarOpcoesProdutos() {
  const atual = seletorProduto.value;
  seletorProduto.innerHTML = '<option value="">Selecione um produto cadastrado</option>' +
    produtos.filter(ehProdutoDePrateleira).map(p => {
      const detalhe = descricaoProduto(p);
      const rotulo = detalhe ? `${p.nome} — ${detalhe}` : p.nome;
      return `<option value="${escapeHtml(p.id)}">${escapeHtml(rotulo)}</option>`;
    }).join("");
  const daPrateleira = produtos.filter(ehProdutoDePrateleira);
  if (daPrateleira.some(p => p.id === atual)) seletorProduto.value = atual;
  if (!daPrateleira.length) seletorProduto.innerHTML = '<option value="">Nenhum produto da prateleira — use "Novo produto" abaixo</option>';
}

async function carregarRegistros() {
  lista.innerHTML = '<p class="mensagem-vazio">Carregando lotes…</p>';
  try {
    const snap = await getDocs(query(
      collection(db, "docesValidade"),
      where("estabelecimentoId", "==", estabelecimentoAtual.id)
    ));
    // Registros antigos da padaria permanecem no Firestore, mas não aparecem
    // nem são editados na área da prateleira. Novas ofertas usam ofertasPadaria.
    registros = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(r => r.tipoControle !== "padaria")
      .sort((a, b) => String(a.dataVencimento || "").localeCompare(String(b.dataVencimento || "")));
    renderizar();
  } catch (erro) {
    console.error("Falha ao carregar validade da prateleira:", erro);
    lista.innerHTML = '<p class="mensagem-vazio">Não foi possível carregar os lotes. Verifique as permissões do Firestore.</p>';
    mostrarToast("Erro ao carregar a validade da prateleira.", "erro");
  }
}

function atualizarResumo() {
  const ativos = registros.filter(r => r.ativo !== false);
  const vencidos = ativos.filter(r => statusDo(r).status === "vencido").length;
  const atencao = ativos.filter(r => statusDo(r).status === "atencao").length;
  $("doces-total-ativos").textContent = String(ativos.length);
  $("doces-total-atencao").textContent = String(atencao);
  $("doces-total-vencidos").textContent = String(vencidos);
}

function cartao(registro) {
  const status = statusDo(registro);
  const encerrado = registro.ativo === false;
  const classe = encerrado ? "doce-card doce-card--encerrado" : "doce-card";
  const quantidade = Number(registro.quantidade) || 0;
  const produto = produtos.find(p => p.id === registro.produtoId);
  const detalhes = produto ? descricaoProduto(produto) : [registro.marca, registro.variante, registro.embalagem, registro.volume].filter(Boolean).join(" · ");
  // Dar baixa sempre exige o motivo: vendido ou vencido. Assim a perda por
  // vencimento da prateleira entra em Perdas, como a das bebidas.
  const botoesBaixa = encerrado
    ? '<button type="button" class="btn-texto" data-acao="reabrir">Reabrir lote</button>'
    : '<button type="button" class="btn-texto" data-acao="vendido">Vendido</button>' +
      '<button type="button" class="btn-texto" data-acao="vencido">Vencido</button>';
  return `<article class="${classe}" data-id="${escapeHtml(registro.id)}">
    <div class="doce-card-conteudo">
      <div class="doce-card-titulo"><h3>${escapeHtml(registro.nome)}</h3><span class="selo">Prateleira</span>${encerrado ? '<span class="selo selo--sem-validade">Encerrado</span>' : seloHtml(status.status)}</div>
      ${detalhes ? `<p class="doce-card-obs">${escapeHtml(detalhes)}</p>` : ""}
      <div class="doce-card-dados">
        <span><strong>${quantidade}</strong> ${quantidade === 1 ? "unidade" : "unidades"}</span>
        <span>Vencimento: <strong>${dataPt(registro.dataVencimento)}</strong></span>
        <span>${escapeHtml(encerrado ? "Fora da venda" : formatarDiasRestantes(status.diasRestantes))}</span>
        ${registro.lote ? `<span>Lote: <strong>${escapeHtml(registro.lote)}</strong></span>` : ""}
      </div>
      ${registro.observacao ? `<p class="doce-card-obs">${escapeHtml(registro.observacao)}</p>` : ""}
    </div>
    <div class="doce-card-acoes">
      <button type="button" class="btn-texto" data-acao="editar">Editar</button>
      ${botoesBaixa}
      <button type="button" class="btn-texto" data-acao="excluir">Excluir</button>
    </div>
  </article>`;
}

function renderizar() {
  atualizarResumo();
  const filtro = $("doces-filtro").value;
  const termo = chaveOpcao($("doces-busca").value);
  const filtrados = registros.filter(r => {
    if (termo && !chaveOpcao(r.nome).includes(termo)) return false;
    if (filtro === "ativos") return r.ativo !== false;
    if (filtro === "encerrados") return r.ativo === false;
    return true;
  });
  if (!filtrados.length && termo) {
    lista.innerHTML = '<p class="mensagem-vazio">Nenhum lote encontrado para essa busca.</p>';
    return;
  }
  if (!filtrados.length) {
    lista.innerHTML = '<div class="painel estado-vazio"><p>Nenhum lote de prateleira neste filtro.</p><span class="legenda">Cadastre um produto na aba Produtos e depois registre seu vencimento aqui.</span></div>';
    return;
  }
  lista.innerHTML = filtrados.map(cartao).join("");
}

function limparFormulario() {
  form.reset();
  $("doce-quantidade").value = "1";
  $("doce-lote").value = "";
  $("doce-observacao").value = "";
  editandoId = null;
  $("doces-form-titulo").textContent = "Adicionar lote";
  $("doce-salvar").textContent = "Salvar lote";
  $("doce-cancelar").hidden = true;
  renderizarOpcoesProdutos();
}

function iniciarEdicao(id) {
  const registro = registros.find(r => r.id === id);
  if (!registro) return;
  editandoId = id;
  renderizarOpcoesProdutos();

  // Compatibilidade com lotes antigos que não tinham vínculo com o catálogo.
  if (registro.produtoId && produtos.some(p => p.id === registro.produtoId)) {
    // Lote antigo de um produto que a lista não mostra mais (ex.: categoria de
    // bebida): inclui a opção para a edição não perder o produto.
    if (![...seletorProduto.options].some(o => o.value === registro.produtoId)) {
      const antigo = produtos.find(p => p.id === registro.produtoId);
      seletorProduto.add(new Option(antigo.nome, antigo.id));
    }
    seletorProduto.value = registro.produtoId;
  } else {
    const legado = `__legado__${registro.id}`;
    seletorProduto.add(new Option(`${registro.nome} (registro anterior)`, legado, true, true));
  }

  $("doce-quantidade").value = String(registro.quantidade ?? 1);
  $("doce-validade").value = registro.dataVencimento || "";
  $("doce-lote").value = registro.lote || "";
  $("doce-observacao").value = registro.observacao || "";
  $("doces-form-titulo").textContent = "Editar lote da prateleira";
  $("doce-salvar").textContent = "Salvar alterações";
  $("doce-cancelar").hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "center" });
  seletorProduto.focus({ preventScroll: true });
}

form.addEventListener("submit", async evento => {
  evento.preventDefault();
  if (salvando || !estabelecimentoAtual) return;
  const produtoId = seletorProduto.value;
  const quantidade = Number($("doce-quantidade").value);
  const dataVencimento = $("doce-validade").value;
  const lote = $("doce-lote").value.trim();
  const observacao = $("doce-observacao").value.trim();
  const registroLegado = editandoId && produtoId === `__legado__${editandoId}`
    ? registros.find(r => r.id === editandoId)
    : null;
  const produto = produtos.find(p => p.id === produtoId);

  if ((!produto && !registroLegado) || !Number.isInteger(quantidade) || quantidade < 1 || quantidade > 1000000 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(dataVencimento) ||
      lote.length > 60 || observacao.length > 240) {
    mostrarToast("Selecione um produto e confira quantidade, lote e validade.", "erro");
    return;
  }

  // Impede lançar duas vezes o mesmo lote (mesmo produto, quantidade, vencimento e código de lote).
  const nomeAlvo = produto ? produto.nome : registroLegado.nome;
  const duplicado = registros.find(r => r.id !== editandoId && r.ativo !== false &&
    (produto ? r.produtoId === produto.id : r.nome === nomeAlvo) &&
    Number(r.quantidade) === quantidade && r.dataVencimento === dataVencimento &&
    String(r.lote || "") === lote);
  if (duplicado) {
    mostrarToast("Este lote já está cadastrado (mesmo produto, quantidade e vencimento). Edite o lote existente.", "erro");
    return;
  }

  salvando = true;
  $("doce-salvar").disabled = true;
  try {
    const dadosProduto = produto ? {
      produtoId: produto.id,
      nome: produto.nome,
      marca: produto.marca || "",
      categoria: produto.categoria || "",
      variante: produto.variante || "",
      embalagem: produto.embalagem || "",
      volume: produto.volume || ""
    } : {
      nome: registroLegado.nome,
      ...(registroLegado.produtoId ? { produtoId: registroLegado.produtoId } : {})
    };
    const dados = {
      ...dadosProduto,
      quantidade,
      tipoControle: "prateleira",
      dataProducao: null,
      dataVencimento,
      lote,
      observacao,
      atualizadoEm: serverTimestamp()
    };
    if (editandoId) {
      await updateDoc(doc(db, "docesValidade", editandoId), dados);
      mostrarToast("Lote da prateleira atualizado.");
    } else {
      await addDoc(collection(db, "docesValidade"), {
        ...dados,
        estabelecimentoId: estabelecimentoAtual.id,
        ativo: true,
        criadoEm: serverTimestamp()
      });
      mostrarToast("Validade da prateleira registrada.");
    }
    limparFormulario();
    await carregarRegistros();
  } catch (erro) {
    console.error("Falha ao salvar validade da prateleira:", erro);
    mostrarToast("Não foi possível salvar. Confira as permissões do Firestore.", "erro");
  } finally {
    salvando = false;
    $("doce-salvar").disabled = false;
  }
});

$("doce-cancelar").addEventListener("click", limparFormulario);
$("doces-filtro").addEventListener("change", renderizar);
$("doces-busca").addEventListener("input", renderizar);

/**
 * Dá baixa em um lote da prateleira informando o motivo (vendido ou vencido).
 * Grava a saída em "saidas" — é o que faz a perda por vencimento aparecer em
 * Perdas e no total de vencidos. Se só parte das unidades saiu, o lote
 * continua ativo com o restante.
 */
async function darBaixa(registro, motivo, botao) {
  const produto = produtos.find(p => p.id === registro.produtoId);
  if (!registro.produtoId || !produto) {
    mostrarToast("Este lote antigo não está ligado a um produto cadastrado. Use Editar, escolha o produto, salve e depois dê a baixa.", "erro");
    return;
  }

  const total = Number(registro.quantidade) || 0;
  const verbo = motivo === "vencido" ? "venceram" : "foram vendidas";
  const resposta = window.prompt(`Quantas unidades ${verbo}? (o lote tem ${total})`, String(total));
  if (resposta === null) return;

  const quantidade = Number(String(resposta).trim().replace(",", "."));
  if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > total) {
    mostrarToast(`Informe um número inteiro entre 1 e ${total}.`, "erro");
    return;
  }

  const custo = Number(produto.precoCusto) || 0;
  const restante = total - quantidade;
  botao.disabled = true;
  try {
    const lote = writeBatch(db);
    lote.set(doc(collection(db, "saidas")), {
      estabelecimentoId: estabelecimentoAtual.id,
      produtoId: produto.id,
      produtoNome: registro.nome,
      motivo,
      quantidade,
      precoCusto: custo,
      valor: quantidade * custo,
      local: "Prateleira",
      dataVencimentoOriginal: registro.dataVencimento || null,
      origem: "validade-doces",
      registradoEm: serverTimestamp()
    });
    lote.update(
      doc(db, "docesValidade", registro.id),
      restante > 0
        ? { quantidade: restante, atualizadoEm: serverTimestamp() }
        : { ativo: false, atualizadoEm: serverTimestamp() }
    );
    await lote.commit();

    const aviso = custo === 0 && motivo === "vencido" ? " Atenção: o produto está sem preço de custo, então o valor da perda ficou R$ 0,00." : "";
    mostrarToast(
      (motivo === "vencido" ? "Perda registrada." : "Venda registrada.") +
      (restante > 0 ? ` Restam ${restante} no lote.` : " Lote encerrado.") + aviso
    );
    await carregarRegistros();
  } catch (erro) {
    console.error("Falha ao dar baixa no lote da prateleira:", erro);
    mostrarToast("Não foi possível registrar a baixa. Confira as permissões do Firestore.", "erro");
    botao.disabled = false;
  }
}

lista.addEventListener("click", async evento => {
  const botao = evento.target.closest("button[data-acao]");
  if (!botao) return;
  const id = botao.closest("[data-id]")?.dataset.id;
  const registro = registros.find(r => r.id === id);
  if (!registro) return;

  const acao = botao.dataset.acao;

  if (acao === "editar") {
    iniciarEdicao(id);
    return;
  }

  if (acao === "vendido" || acao === "vencido") {
    await darBaixa(registro, acao, botao);
    return;
  }

  if (acao === "excluir") {
    if (!window.confirm("Excluir este lote de vez? Use isto para lançamentos errados. Vendas e perdas já registradas não são apagadas.")) return;
    botao.disabled = true;
    try {
      await deleteDoc(doc(db, "docesValidade", id));
      if (editandoId === id) limparFormulario();
      mostrarToast("Lote excluído.");
      await carregarRegistros();
    } catch (erro) {
      console.error("Falha ao excluir o lote:", erro);
      mostrarToast("Não foi possível excluir o lote. Confira as permissões do Firestore.", "erro");
      botao.disabled = false;
    }
    return;
  }

  if (acao === "reabrir") {
    const confirmou = window.confirm("Reabrir não desfaz a venda ou a perda já registrada para este lote. Reabrir só se o lote foi encerrado por engano. Continuar?");
    if (!confirmou) return;
    botao.disabled = true;
    try {
      await updateDoc(doc(db, "docesValidade", id), {
        ativo: true,
        atualizadoEm: serverTimestamp()
      });
      mostrarToast("Lote reaberto para acompanhamento.");
      await carregarRegistros();
    } catch (erro) {
      console.error("Falha ao reabrir o lote:", erro);
      mostrarToast("Não foi possível reabrir o lote.", "erro");
      botao.disabled = false;
    }
  }
});

// ---------- Novo produto da prateleira (direto desta tela) ----------
// O cadastro nasce aqui, onde o produto é usado. Ele recebe a categoria
// "Prateleira", que o mantém fora das listas de bebidas.

let criandoProduto = false;

async function cadastrarProdutoPrateleira() {
  if (criandoProduto || !estabelecimentoAtual) return;
  const nome = $("doce-novo-nome").value.trim().replace(/\s+/g, " ");
  const marca = $("doce-novo-marca").value.trim();
  const textoCusto = $("doce-novo-custo").value.trim().replace(",", ".");
  const custo = textoCusto === "" ? null : Number(textoCusto);

  if (!nome || nome.length > 160 || marca.length > 100 ||
      (custo !== null && (!Number.isFinite(custo) || custo < 0 || custo > 1000000))) {
    mostrarToast("Informe o nome do produto e confira o preço de custo.", "erro");
    return;
  }

  const existente = produtos.find(p => chaveOpcao(p.nome) === chaveOpcao(nome) && chaveOpcao(p.marca) === chaveOpcao(marca));
  if (existente) {
    if (ehProdutoDePrateleira(existente)) {
      seletorProduto.value = existente.id;
      $("doce-novo-produto").open = false;
      mostrarToast(`"${existente.nome}" já estava cadastrado. Selecionei o produto.`);
    } else {
      mostrarToast(`"${existente.nome}" já existe como bebida. Em Produtos, mude a categoria para Prateleira se ele for da prateleira.`, "erro");
    }
    return;
  }

  criandoProduto = true;
  const botao = $("doce-novo-salvar");
  botao.disabled = true;
  try {
    const dados = {
      estabelecimentoId: estabelecimentoAtual.id,
      nome,
      marca,
      categoria: CATEGORIA_PRATELEIRA,
      localEstoque: "seco",
      locaisEstoque: ["seco"],
      precoCusto: custo,
      ativo: true,
      criadoEm: serverTimestamp(),
      atualizadoEm: serverTimestamp()
    };
    const ref = await addDoc(collection(db, "produtos"), dados);
    produtos.push({ id: ref.id, ...dados, criadoEm: null, atualizadoEm: null });
    produtos.sort((a, b) => String(a.nome || "").localeCompare(String(b.nome || ""), "pt-BR", { sensitivity: "base" }));
    renderizarOpcoesProdutos();
    seletorProduto.value = ref.id;
    $("doce-novo-nome").value = "";
    $("doce-novo-marca").value = "";
    $("doce-novo-custo").value = "";
    $("doce-novo-produto").open = false;
    mostrarToast(`Produto "${nome}" cadastrado. Agora informe a quantidade e o vencimento.` + (custo === null ? " Sem preço de custo, o valor da perda ficará R$ 0,00." : ""));
    $("doce-quantidade").focus();
  } catch (erro) {
    console.error("Falha ao cadastrar produto da prateleira:", erro);
    mostrarToast("Não foi possível cadastrar o produto. Confira as permissões do Firestore.", "erro");
  } finally {
    criandoProduto = false;
    botao.disabled = false;
  }
}

$("doce-novo-salvar").addEventListener("click", cadastrarProdutoPrateleira);
// Enter nesses campos cadastra o produto, em vez de enviar o formulário do lote.
["doce-novo-nome", "doce-novo-marca", "doce-novo-custo"].forEach(id => {
  $(id).addEventListener("keydown", evento => {
    if (evento.key !== "Enter") return;
    evento.preventDefault();
    cadastrarProdutoPrateleira();
  });
});
