import { db } from "./firebase-config.js";
import { protegerPagina } from "./auth-guard.js";
import { iniciarNavegacao } from "./nav.js";
import { mostrarToast } from "./toast.js";
import {
  OPCOES_CATEGORIA, OPCOES_EMBALAGEM, OPCOES_VOLUME,
  CHAVE_SEM_VALOR, chaveOpcao, rotuloPadronizado
} from "./opcoes-produto.js";
import {
  collection, query, where, limit, getDocs, addDoc, setDoc, updateDoc, runTransaction,
  doc, writeBatch, increment, serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

iniciarNavegacao();

let estabelecimentoAtual = null;
let usuarioAtual = null;
let produtos = [];
let estoqueMap = {};
let movimentos = [];
let movimentosDisponiveis = true;
let sessoesDisponiveis = true;
let contagensDisponiveis = true;
let sessoes = [];
let sessaoAtual = null;
let contagens = {};
// Local nominal da sessão (as regras exigem um valor). A vistoria é única:
// cada contagem guarda o seu próprio local (geladeira ou seco).
const LOCAL_SESSAO = "geladeira";
const LOCAIS = ["geladeira", "seco"];
let planoImportacao = null;

const ROTULO_LOCAL = { geladeira: "Geladeira", seco: "Parte seca" };
const CAMPO_LOTE = { geladeira: "Geladeira", seco: "Estoque seco" };
const lista = document.getElementById("lista-estoque");
const campoBusca = document.getElementById("campo-busca");
const painelSessao = document.getElementById("estado-sessao");
const secaoContagem = document.getElementById("secao-contagem");
const painelRevisao = document.getElementById("painel-revisao");

// Filtros da lista do WhatsApp: guardam as chaves marcadas em cada grupo.
// Grupo vazio = sem filtro (entram todos).
const filtrosLista = { categoria: new Set(), embalagem: new Set() };
const GRUPOS_FILTRO = {
  categoria: { campo: "categoria", opcoes: OPCOES_CATEGORIA, rotuloSem: "Sem categoria", container: "chips-lista-categoria" },
  embalagem: { campo: "embalagem", opcoes: OPCOES_EMBALAGEM, rotuloSem: "Sem embalagem", container: "chips-lista-embalagem" }
};

function numero(v) { return Number(v) || 0; }
function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}
function dataMillis(v) {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (v instanceof Date) return v.getTime();
  return 0;
}
function nomeApresentacao(p) {
  return [p.marca, p.nome, p.variante, p.embalagem, p.volume].filter(Boolean).join(" · ");
}
function normalizarBusca(valor) {
  return String(valor ?? "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();
}
function textoBuscaProduto(p) {
  return [p.nome, p.marca, p.categoria, p.variante, p.embalagem, p.volume, p.codigoBarras]
    .filter(Boolean).join(" ");
}
function produtoEstaNoLocal(produto, local) {
  const locais = Array.isArray(produto.locaisEstoque) && produto.locaisEstoque.length
    ? produto.locaisEstoque
    : (produto.localEstoque ? [produto.localEstoque] : []);
  return locais.includes(local);
}
function produtosDaVistoria() {
  // A vistoria lista todos os produtos ativos, tenham ou não local definido.
  return produtos.filter(p => {
    if (p.ativo === false) return false;
    // A sessão guarda o foco escolhido no início. Campos ausentes em sessões
    // antigas significam "todos", preservando a compatibilidade histórica.
    if (sessaoAtual?.categoriaFiltro && chaveOpcao(p.categoria) !== chaveOpcao(sessaoAtual.categoriaFiltro)) return false;
    if (sessaoAtual?.embalagemFiltro && chaveOpcao(p.embalagem) !== chaveOpcao(sessaoAtual.embalagemFiltro)) return false;
    return true;
  });
}
function chaveContagem(produtoId, local) { return produtoId + "|" + local; }
// Contagens obrigatórias: cada produto precisa de contagem nos locais em que já está cadastrado.
function contagensPendentes() {
  const pendentes = [];
  produtosDaVistoria().forEach(p => LOCAIS.forEach(local => {
    if (produtoEstaNoLocal(p, local) && !contagens[chaveContagem(p.id, local)]) pendentes.push({ produto:p, local });
  }));
  return pendentes;
}
function contagensDaVistoria() {
  const ids = new Set(produtosDaVistoria().map(p => p.id));
  return Object.values(contagens).filter(c => ids.has(c.produtoId) && LOCAIS.includes(c.local));
}
function descreverPendentes(pendentes, max) {
  return pendentes.slice(0, max).map(x => nomeApresentacao(x.produto) + " (" + ROTULO_LOCAL[x.local].toLowerCase() + ")").join(", ");
}
function obterSessaoLocal() {
  return sessoes.filter(s => s.status !== "finalizada")
    .sort((a,b) => dataMillis(b.updatedAt || b.createdAt) - dataMillis(a.updatedAt || a.createdAt))[0] || null;
}

function obterUltimaSessaoFinalizadaLocal() {
  return sessoes.filter(s => s.status === "finalizada")
    .sort((a,b) => dataMillis(b.finalizadaEm || b.updatedAt || b.createdAt) - dataMillis(a.finalizadaEm || a.updatedAt || a.createdAt))[0] || null;
}
function formatarDataHora(valor) {
  const ms = dataMillis(valor);
  return ms ? new Date(ms).toLocaleString("pt-BR", { dateStyle:"short", timeStyle:"short" }) : "agora";
}

// Preenche as listas do cadastro rápido (categoria, embalagem e volume)
// com as opções compartilhadas em opcoes-produto.js.
function preencherOpcoesDoCadastro() {
  const preencher = (id, opcoes) => {
    const select = document.getElementById(id);
    select.innerHTML = '<option value="">Selecione…</option>' +
      opcoes.map(o => '<option value="' + esc(o) + '">' + esc(o) + '</option>').join("");
  };
  preencher("np-categoria", OPCOES_CATEGORIA);
  preencher("np-embalagem", OPCOES_EMBALAGEM);
  document.getElementById("opcoes-volume").innerHTML =
    OPCOES_VOLUME.map(v => '<option value="' + esc(v) + '"></option>').join("");
}
preencherOpcoesDoCadastro();

protegerPagina(async ({ estabelecimento, user }) => {
  estabelecimentoAtual = estabelecimento;
  usuarioAtual = user;
  document.getElementById("nome-estabelecimento").textContent = estabelecimento.nome;
  try {
    await carregarTudo();
  } catch (erro) {
    console.error(erro);
    painelSessao.innerHTML = '<p class="mensagem-vazio">Não foi possível carregar o estoque. Confira as regras do Firestore para estoque, movimentosEstoque, vistoriasEstoque e contagensEstoque.</p>';
  }
});

document.getElementById("form-transferencia")?.addEventListener("submit", transferirEstoque);

campoBusca.addEventListener("input", renderizarLista);

async function carregarTudo() {
  // Produtos, saldos e sessões são dados essenciais para operar a tela.
  // O histórico de movimentos é carregado separadamente: uma falha nele não
  // deve apagar visualmente todo o estoque já salvo.
  // Produtos e saldos são o núcleo da tela. Carregue-os primeiro, sem
  // acoplar sua exibição à disponibilidade das coleções auxiliares.
  const [prodSnap, estoqueSnap] = await Promise.all([
    getDocs(query(collection(db, "produtos"), where("estabelecimentoId", "==", estabelecimentoAtual.id))),
    getDocs(query(collection(db, "estoque"), where("estabelecimentoId", "==", estabelecimentoAtual.id)))
  ]);

  produtos = prodSnap.docs.map(d => ({ id:d.id, ...d.data() }))
    .sort((a,b) => nomeApresentacao(a).localeCompare(nomeApresentacao(b), "pt-BR", { sensitivity:"base" }));
  preencherProdutosTransferencia();
  estoqueMap = {};
  estoqueSnap.forEach(d => {
    const e = d.data();
    estoqueMap[d.id] = { id:d.id, ...e, geladeira:numero(e.geladeira), seco:numero(e.seco) };
  });

  // Uma falha nas vistorias não pode apagar o estoque visível.
  sessoesDisponiveis = true;
  try {
    const sessoesSnap = await getDocs(query(
      collection(db, "vistoriasEstoque"),
      where("estabelecimentoId", "==", estabelecimentoAtual.id)
    ));
    sessoes = sessoesSnap.docs.map(d => ({ id:d.id, ...d.data() }));
  } catch (erro) {
    sessoesDisponiveis = false;
    sessoes = [];
    console.error("Sessões de vistoria indisponíveis:", erro);
  }

  movimentosDisponiveis = true;
  try {
    // Só confirma que o livro está acessível (1 leitura). O histórico completo
    // é consultado apenas ao finalizar uma vistoria, em finalizarSessao().
    const movSnap = await getDocs(query(
      collection(db, "movimentosEstoque"),
      where("estabelecimentoId", "==", estabelecimentoAtual.id),
      limit(1)
    ));
    movimentos = movSnap.docs.map(d => ({ id:d.id, ...d.data() }));
  } catch (erro) {
    movimentosDisponiveis = false;
    movimentos = [];
    console.error("Histórico de movimentos indisponível:", erro);
  }

  sessaoAtual = obterSessaoLocal();
  contagensDisponiveis = true;
  try {
    await carregarContagensDaSessao();
  } catch (erro) {
    contagensDisponiveis = false;
    contagens = {};
    console.error("Contagens da vistoria indisponíveis:", erro);
  }
  renderizarTudo();

  if (!sessoesDisponiveis) {
    mostrarToast("Estoque carregado. As vistorias estão indisponíveis; operações de contagem foram bloqueadas.", "erro");
  } else if (!contagensDisponiveis) {
    mostrarToast("Estoque carregado. Não foi possível ler as contagens existentes; esta vistoria ficará bloqueada para evitar sobrescritas.", "erro");
  }
  if (!movimentosDisponiveis) {
    mostrarToast("Estoque carregado, mas o histórico de movimentos falhou. A finalização da vistoria ficará bloqueada até a conexão ser restabelecida.", "erro");
  }

  try {
    await prepararImportacao();
  } catch (erro) {
    console.error("Não foi possível preparar a importação de lotes:", erro);
    mostrarToast("Estoque carregado, mas a verificação de lotes para importação falhou.", "erro");
  }
}

async function carregarContagensDaSessao() {
  contagens = {};
  if (!sessaoAtual) return;
  const snap = await getDocs(query(collection(db, "contagensEstoque"), where("estabelecimentoId", "==", estabelecimentoAtual.id), where("sessaoId", "==", sessaoAtual.id)));
  snap.forEach(d => { const c = d.data(); contagens[chaveContagem(c.produtoId, c.local)] = { id:d.id, ...c }; });
}

function renderizarTudo() {
  atualizarResumo();
  renderizarEstoqueBaixo();
  renderizarSessao();
  renderizarEtapasSalvas();
  renderizarLista();
  preencherFiltrosListaWhatsApp();
  if (localListaWhatsApp) gerarListaWhatsApp(localListaWhatsApp);
}

function renderizarEtapasSalvas() {
  const container = document.getElementById("lista-etapas-estoque");
  if (!container) return;
  if (!sessoesDisponiveis) {
    container.innerHTML = '<p class="mensagem-vazio">Não foi possível consultar as etapas salvas.</p>';
    return;
  }
  const finalizadas = sessoes
    .filter(s => s.status === "finalizada")
    .sort((a,b) => dataMillis(b.finalizadaEm || b.updatedAt || b.createdAt) - dataMillis(a.finalizadaEm || a.updatedAt || a.createdAt));
  const recentes = new Map();
  finalizadas.forEach(s => {
    const categoria = String(s.categoriaFiltro || "").trim() || "Todos os tipos";
    const embalagem = String(s.embalagemFiltro || "").trim();
    const chave = categoria.toLocaleLowerCase("pt-BR") + "|" + embalagem.toLocaleLowerCase("pt-BR");
    if (!recentes.has(chave)) recentes.set(chave, s);
  });
  if (!recentes.size) {
    container.innerHTML = '<p class="mensagem-vazio">Nenhuma etapa finalizada ainda. Comece pelo grupo que você está contando agora.</p>';
    return;
  }
  container.innerHTML = [...recentes.values()].map(s => {
    const grupo = [s.categoriaFiltro || "Todos os tipos", s.embalagemFiltro].filter(Boolean).join(" · ");
    return '<article class="stock-item"><div class="stock-item-head"><div><strong>' + esc(grupo) +
      '</strong><small>Última conferência: ' + esc(formatarDataHora(s.finalizadaEm || s.updatedAt || s.createdAt)) +
      ' · ' + numero(s.quantidadeItensContados) + ' contagens</small></div><span class="selo selo--normal">Salvo</span></div></article>';
  }).join("");
}

function preencherProdutosTransferencia() {
  const select = document.getElementById("transferencia-produto");
  if (!select) return;
  const selecionado = select.value;
  const ativos = produtos.filter(p => p.ativo !== false)
    .sort((a,b) => nomeApresentacao(a).localeCompare(nomeApresentacao(b), "pt-BR", {sensitivity:"base"}));
  select.innerHTML = '<option value="">Selecione…</option>' +
    ativos.map(p => '<option value="' + esc(p.id) + '">' + esc(nomeApresentacao(p)) + '</option>').join("");
  if (ativos.some(p => p.id === selecionado)) select.value = selecionado;
}

async function transferirEstoque(evento) {
  evento.preventDefault();
  const produtoId = document.getElementById("transferencia-produto").value;
  const origem = document.getElementById("transferencia-origem").value;
  const destino = document.getElementById("transferencia-destino").value;
  const quantidade = Number(document.getElementById("transferencia-quantidade").value);
  const produto = produtos.find(p => p.id === produtoId);
  if (!produto) {
    mostrarToast("Selecione um produto.", "erro");
    return;
  }
  if (origem === destino) {
    mostrarToast("Origem e destino precisam ser diferentes.", "erro");
    return;
  }
  if (!Number.isInteger(quantidade) || quantidade <= 0) {
    mostrarToast("Informe uma quantidade inteira maior que zero.", "erro");
    return;
  }

  const botao = document.getElementById("btn-transferir");
  botao.disabled = true;
  const textoOriginal = botao.textContent;
  botao.textContent = "Transferindo…";
  try {
    const estoqueRef = doc(db, "estoque", produtoId);
    const produtoRef = doc(db, "produtos", produtoId);
    const movimentoSaidaRef = doc(collection(db, "movimentosEstoque"));
    const movimentoEntradaRef = doc(collection(db, "movimentosEstoque"));
    const rotuloOrigem = CAMPO_LOTE[origem];
    const rotuloDestino = CAMPO_LOTE[destino];
    const consultaLotes = query(
      collection(db, "lotes"),
      where("estabelecimentoId", "==", estabelecimentoAtual.id),
      where("produtoId", "==", produtoId)
    );

    // O SDK Web não aceita tx.get(query). Consultamos os IDs dos lotes
    // antes e lemos cada documento individualmente dentro da transação.
    const lotesConsultaSnap = await getDocs(consultaLotes);
    const lotesRefs = lotesConsultaSnap.docs.map(d => ({ id:d.id, ref:d.ref }));

    await runTransaction(db, async tx => {
      const snapshots = await Promise.all([
        tx.get(estoqueRef),
        tx.get(produtoRef),
        ...lotesRefs.map(lote => tx.get(lote.ref))
      ]);
      const estoqueSnap = snapshots[0];
      const produtoSnap = snapshots[1];
      const lotesSnaps = snapshots.slice(2);
      if (!estoqueSnap.exists() || !produtoSnap.exists()) {
        throw new Error("Produto sem saldo registrado. Faça uma contagem ou registre uma entrada antes de transferir.");
      }
      const saldo = estoqueSnap.data();
      const quantidadeOrigem = numero(saldo[origem]);
      const quantidadeDestino = numero(saldo[destino]);
      if (quantidadeOrigem < quantidade) {
        throw new Error("Saldo insuficiente na origem. Disponível: " + quantidadeOrigem + " un.");
      }
      const dadosProduto = produtoSnap.data();
      const locaisAtuais = Array.isArray(dadosProduto.locaisEstoque) && dadosProduto.locaisEstoque.length
        ? dadosProduto.locaisEstoque
        : [dadosProduto.localEstoque].filter(local => ["geladeira","seco"].includes(local));
      const locaisEstoque = [...new Set([...locaisAtuais, origem, destino])];

      tx.update(estoqueRef, {
        [origem]: quantidadeOrigem - quantidade,
        [destino]: quantidadeDestino + quantidade,
        atualizadoEm: serverTimestamp()
      });
      tx.update(produtoRef, {
        locaisEstoque,
        localEstoque: ["geladeira","seco"].includes(dadosProduto.localEstoque) ? dadosProduto.localEstoque : origem
      });

      // Lotes com validade acompanham a transferência. Lotes inteiros mudam
      // de local; lotes parciais são divididos para preservar quantidade e data.
      const lotesDaOrigem = lotesRefs
        .map((lote, indice) => ({
          id:lote.id,
          ref:lote.ref,
          ...(lotesSnaps[indice].exists() ? lotesSnaps[indice].data() : {})
        }))
        .filter((l, indice) => lotesSnaps[indice].exists()
          && !l.importadoParaEstoque && !l.encerrado
          && l.local === rotuloOrigem && numero(l.quantidade) > 0)
        .sort((a,b) => String(a.dataVencimento || "9999-12-31").localeCompare(String(b.dataVencimento || "9999-12-31")));
      let restanteParaLotes = quantidade;
      lotesDaOrigem.forEach(lote => {
        if (restanteParaLotes <= 0) return;
        const quantidadeLote = numero(lote.quantidade);
        const quantidadeMovida = Math.min(restanteParaLotes, quantidadeLote);
        if (quantidadeMovida <= 0) return;
        if (quantidadeMovida === quantidadeLote) {
          tx.update(lote.ref, {
            local: rotuloDestino,
            transferidoEm: serverTimestamp()
          });
        } else {
          const novoLoteRef = doc(collection(db, "lotes"));
          tx.update(lote.ref, {
            quantidade: quantidadeLote - quantidadeMovida
          });
          const dadosNovoLote = { ...lote };
          delete dadosNovoLote.id;
          delete dadosNovoLote.ref;
          tx.set(novoLoteRef, {
            ...dadosNovoLote,
            quantidade: quantidadeMovida,
            local: rotuloDestino,
            transferidoDeLoteId: lote.id,
            transferidoEm: serverTimestamp()
          });
        }
        restanteParaLotes -= quantidadeMovida;
      });

      tx.set(movimentoSaidaRef, {
        estabelecimentoId: estabelecimentoAtual.id,
        produtoId,
        produtoNome: nomeApresentacao(produto),
        local: origem,
        tipo: "transferencia_saida",
        quantidade,
        delta: -quantidade,
        deLocal: origem,
        paraLocal: destino,
        origem: "transferencia",
        registradoEm: serverTimestamp()
      });
      tx.set(movimentoEntradaRef, {
        estabelecimentoId: estabelecimentoAtual.id,
        produtoId,
        produtoNome: nomeApresentacao(produto),
        local: destino,
        tipo: "transferencia_entrada",
        quantidade,
        delta: quantidade,
        deLocal: origem,
        paraLocal: destino,
        origem: "transferencia",
        registradoEm: serverTimestamp()
      });
    });

    document.getElementById("transferencia-quantidade").value = "";
    mostrarToast("Transferência registrada. O total geral foi preservado.", "ok");
    await carregarTudo();
    preencherProdutosTransferencia();
  } catch (erro) {
    console.error(erro);
    mostrarToast(erro.message || "Não foi possível transferir o estoque.", "erro");
  } finally {
    botao.disabled = false;
    botao.textContent = textoOriginal;
  }
}

function renderizarEstoqueBaixo() {
  const totalEl = document.getElementById("estoque-baixo-total");
  const listaEl = document.getElementById("lista-estoque-baixo");
  if (!totalEl || !listaEl) return;

  const itens = produtos
    .filter(p => p.ativo !== false && (Array.isArray(p.locaisEstoque) && p.locaisEstoque.length
      ? p.locaisEstoque.some(local => ["geladeira","seco"].includes(local))
      : ["geladeira","seco"].includes(p.localEstoque)) && p.estoqueMinimo !== undefined && p.estoqueMinimo !== null && p.estoqueMinimo !== "")
    .map(p => {
      const saldo = estoqueMap[p.id] || {};
      const locais = Array.isArray(p.locaisEstoque) && p.locaisEstoque.length ? p.locaisEstoque : [p.localEstoque];
      const total = locais.reduce((soma, local) => soma + numero(saldo[local]), 0);
      const minimo = numero(p.estoqueMinimo);
      return { produto:p, total, minimo, local:locais.map(local => ROTULO_LOCAL[local]).join(" + ") };
    })
    .filter(i => i.total <= i.minimo)
    .sort((a,b) => (a.total-a.minimo) - (b.total-b.minimo) || nomeApresentacao(a.produto).localeCompare(nomeApresentacao(b.produto), "pt-BR", {sensitivity:"base"}));

  totalEl.textContent = String(itens.length);
  if (!itens.length) {
    listaEl.innerHTML = '<p class="mensagem-vazio">Nenhum produto está no limite ou abaixo do estoque mínimo cadastrado.</p>';
    return;
  }

  listaEl.innerHTML = "";
  itens.forEach(i => {
    const item = document.createElement("article");
    item.className = "stock-item";
    item.innerHTML = '<div class="stock-item-head"><div><strong>' + esc(nomeApresentacao(i.produto)) + '</strong><small>Estoque mínimo: ' + i.minimo + ' un.</small></div><span class="selo selo--atencao">' + (i.total === 0 ? "Sem estoque" : "Estoque baixo") + '</span></div>' +
      '<div class="stock-item-meta">Saldo em ' + esc(i.local) + ': <strong>' + i.total + ' un.</strong></div>';
    listaEl.appendChild(item);
  });
}

function nomeCurtoWhatsApp(produto, todosProdutos) {
  const marca = String(produto.marca || "").trim();
  const nome = String(produto.nome || "").trim();
  const volume = String(produto.volume || "").trim();
  const variante = String(produto.variante || "").trim();

  // Prioriza a marca quando o nome do cadastro repete essa mesma informação.
  let principal = nome || marca || "Produto";
  if (marca && nome.toLocaleLowerCase("pt-BR").includes(marca.toLocaleLowerCase("pt-BR"))) {
    principal = marca;
  } else if (marca && nome) {
    principal = marca + " " + nome;
  }

  let curto = [principal, volume].filter(Boolean).join(" ");
  const iguais = todosProdutos.filter(p => {
    const outraMarca = String(p.marca || "").trim();
    const outroNome = String(p.nome || "").trim();
    let outroPrincipal = outroNome || outraMarca || "Produto";
    if (outraMarca && outroNome.toLocaleLowerCase("pt-BR").includes(outraMarca.toLocaleLowerCase("pt-BR"))) {
      outroPrincipal = outraMarca;
    } else if (outraMarca && outroNome) {
      outroPrincipal = outraMarca + " " + outroNome;
    }
    return [outroPrincipal, String(p.volume || "").trim()].filter(Boolean).join(" ").toLocaleLowerCase("pt-BR") === curto.toLocaleLowerCase("pt-BR");
  });

  // Só acrescenta a variante quando ela é necessária para diferenciar itens.
  if (iguais.length > 1 && variante) curto = [principal, variante, volume].filter(Boolean).join(" ");
  // Último recurso para evitar nomes iguais na mensagem.
  if (iguais.length > 1 && !variante) curto = [principal, nome !== principal ? nome : "", volume].filter(Boolean).join(" ");
  return curto;
}

let localListaWhatsApp = null;

// ---------- Filtros da lista do WhatsApp (escolha múltipla) ----------

function chaveDoProduto(produto, grupo) {
  const chave = chaveOpcao(produto[GRUPOS_FILTRO[grupo].campo]);
  return chave || CHAVE_SEM_VALOR;
}

// Opções que aparecem como botões: só o que existe nos produtos cadastrados,
// sem repetir "suco" e "Suco", com "Sem ..." sempre por último.
function opcoesDoFiltro(grupo) {
  const cfg = GRUPOS_FILTRO[grupo];
  const mapa = new Map();
  produtos.forEach(p => {
    const chave = chaveDoProduto(p, grupo);
    if (mapa.has(chave)) return;
    mapa.set(chave, chave === CHAVE_SEM_VALOR ? cfg.rotuloSem : rotuloPadronizado(p[cfg.campo], cfg.opcoes));
  });
  return [...mapa.entries()]
    .map(([chave, rotulo]) => ({ chave, rotulo }))
    .sort((a, b) => {
      if (a.chave === CHAVE_SEM_VALOR) return 1;
      if (b.chave === CHAVE_SEM_VALOR) return -1;
      return a.rotulo.localeCompare(b.rotulo, "pt-BR", { sensitivity:"base" });
    });
}

function rotulosSelecionados(grupo) {
  return opcoesDoFiltro(grupo).filter(i => filtrosLista[grupo].has(i.chave)).map(i => i.rotulo);
}

function produtoPassaNoFiltro(produto) {
  // "Ou" dentro de cada grupo; "e" entre os grupos.
  return Object.keys(GRUPOS_FILTRO).every(grupo => {
    const marcados = filtrosLista[grupo];
    return marcados.size === 0 || marcados.has(chaveDoProduto(produto, grupo));
  });
}

function atualizarResumoFiltros() {
  const tipos = rotulosSelecionados("categoria");
  const embalagens = rotulosSelecionados("embalagem");
  document.getElementById("resumo-filtros-lista").textContent =
    "Mostrando: " + (tipos.length ? tipos.join(", ") : "todos os tipos") +
    " · " + (embalagens.length ? embalagens.join(", ") : "todas as embalagens");
  document.getElementById("btn-limpar-filtros-lista").hidden = !(tipos.length || embalagens.length);
}

function preencherFiltrosListaWhatsApp() {
  Object.keys(GRUPOS_FILTRO).forEach(grupo => {
    const container = document.getElementById(GRUPOS_FILTRO[grupo].container);
    const itens = opcoesDoFiltro(grupo);
    const existentes = new Set(itens.map(i => i.chave));
    // Remove marcações de opções que deixaram de existir, para não filtrar "no escuro".
    [...filtrosLista[grupo]].forEach(chave => { if (!existentes.has(chave)) filtrosLista[grupo].delete(chave); });

    if (!itens.length) {
      container.innerHTML = '<span class="legenda">Nenhum produto cadastrado.</span>';
      return;
    }
    container.innerHTML = itens.map(i => {
      const ativo = filtrosLista[grupo].has(i.chave);
      return '<button type="button" class="chip-filtro' + (ativo ? ' chip-filtro--ativo' : '') + '" data-grupo="' + grupo + '" data-chave="' + esc(i.chave) + '" aria-pressed="' + ativo + '">' + esc(i.rotulo) + '</button>';
    }).join("");
  });
  atualizarResumoFiltros();
}

function gerarListaWhatsApp(local) {
  localListaWhatsApp = local;
  const rotulo = ROTULO_LOCAL[local];
  const itens = produtos
    .filter(p => p.ativo !== false && produtoEstaNoLocal(p, local))
    .filter(produtoPassaNoFiltro)
    .map(p => ({ produto: p, quantidade: numero((estoqueMap[p.id] || {})[local]) }))
    .filter(i => i.quantidade > 0)
    .sort((a,b) => nomeCurtoWhatsApp(a.produto, produtos).localeCompare(nomeCurtoWhatsApp(b.produto, produtos), "pt-BR", { sensitivity:"base" }));
  const filtros = [
    rotulosSelecionados("categoria").join(", "),
    rotulosSelecionados("embalagem").join(", ")
  ].filter(Boolean);
  const linhas = [
    "📦 ESTOQUE — " + rotulo.toLocaleUpperCase("pt-BR") + (filtros.length ? " — " + filtros.join(" / ").toLocaleUpperCase("pt-BR") : ""),
    new Date().toLocaleDateString("pt-BR"),
    "",
    ...(itens.length ? itens.map(i => "• " + nomeCurtoWhatsApp(i.produto, produtos) + " — " + i.quantidade + " un.") : ["Nenhum produto com saldo corresponde aos filtros selecionados."])
  ];
  const campo = document.getElementById("texto-lista-whatsapp");
  campo.value = linhas.join("\n");
  campo.dataset.local = local;
  document.getElementById("btn-copiar-lista").disabled = itens.length === 0;
}

document.getElementById("btn-lista-geladeira").addEventListener("click", () => gerarListaWhatsApp("geladeira"));
document.getElementById("btn-lista-seco").addEventListener("click", () => gerarListaWhatsApp("seco"));

// Um único listener cuida de todos os botões de filtro (tipo e embalagem).
document.getElementById("painel-lista-whatsapp").addEventListener("click", e => {
  const chip = e.target.closest(".chip-filtro");
  if (!chip) return;
  const { grupo, chave } = chip.dataset;
  const marcados = filtrosLista[grupo];
  if (marcados.has(chave)) marcados.delete(chave); else marcados.add(chave);
  const ativo = marcados.has(chave);
  chip.classList.toggle("chip-filtro--ativo", ativo);
  chip.setAttribute("aria-pressed", String(ativo));
  atualizarResumoFiltros();
  if (localListaWhatsApp) gerarListaWhatsApp(localListaWhatsApp);
});

document.getElementById("btn-limpar-filtros-lista").addEventListener("click", () => {
  filtrosLista.categoria.clear();
  filtrosLista.embalagem.clear();
  preencherFiltrosListaWhatsApp();
  if (localListaWhatsApp) gerarListaWhatsApp(localListaWhatsApp);
});

document.getElementById("btn-copiar-lista").addEventListener("click", async () => {
  const campo = document.getElementById("texto-lista-whatsapp");
  if (!campo.value.trim()) {
    mostrarToast("Gere uma lista antes de copiar.", "erro");
    return;
  }
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(campo.value);
    } else {
      campo.focus();
      campo.select();
      if (!document.execCommand("copy")) throw new Error("Cópia não disponível");
    }
    mostrarToast("Lista copiada. Agora é só colar no WhatsApp.", "ok");
  } catch (erro) {
    console.error(erro);
    campo.focus();
    campo.select();
    mostrarToast("Selecione o texto e copie manualmente.", "erro");
  }
});

function atualizarResumo() {
  const produtosLista = produtosDaVistoria();
  const contados = new Set(contagensDaVistoria().map(c => c.produtoId)).size;
  document.getElementById("resumo-produtos").textContent = String(produtosLista.length);
  document.getElementById("resumo-contados").textContent = String(contados);
  document.getElementById("resumo-data").textContent = sessaoAtual
    ? "Etapa em andamento. Salve este grupo para depois iniciar outro."
    : "Nenhuma etapa em andamento. Inicie pelo grupo que deseja contar agora.";
}

function renderizarSessao() {
  secaoContagem.hidden = true;
  painelRevisao.hidden = true;
  if (!sessoesDisponiveis) {
    painelSessao.innerHTML = '<h2>Vistoria indisponível</h2><p class="mensagem-vazio">Não foi possível consultar as sessões salvas. O estoque existente continua visível, mas novas operações de vistoria foram bloqueadas.</p>';
    return;
  }
  if (sessaoAtual && !contagensDisponiveis) {
    painelSessao.innerHTML = '<h2>Vistoria protegida</h2><p class="mensagem-vazio">Não foi possível consultar as contagens já salvas. Nenhuma contagem pode ser alterada até a leitura ser restabelecida.</p>';
    return;
  }
  if (!sessaoAtual) {
    const ultimaFinalizada = obterUltimaSessaoFinalizadaLocal();
    const resumoAnterior = ultimaFinalizada
      ? '<p class="legenda">Última vistoria finalizada em ' + formatarDataHora(ultimaFinalizada.finalizadaEm || ultimaFinalizada.updatedAt || ultimaFinalizada.createdAt) +
        (Number.isFinite(Number(ultimaFinalizada.quantidadeItensContados)) ? ' · ' + Number(ultimaFinalizada.quantidadeItensContados) + ' produtos registrados.' : '.') +
        '</p>'
      : '<p class="legenda">Nenhuma vistoria anterior registrada.</p>';
    const produtosDisponiveis = produtos.filter(p => p.ativo !== false);
    const opcoesUnicas = campo => [...new Set(produtosDisponiveis.map(p => String(p[campo] || "").trim()).filter(Boolean))]
      .sort((a,b) => a.localeCompare(b, "pt-BR", {sensitivity:"base"}));
    const opcoesSelect = (campo, rotuloTodos) => '<option value="">' + rotuloTodos + '</option>' +
      opcoesUnicas(campo).map(valor => '<option value="' + esc(valor) + '">' + esc(valor) + '</option>').join("");
    painelSessao.innerHTML = '<h2>Etapa de contagem</h2>' + resumoAnterior +
      '<p class="legenda">Escolha o grupo que vai conferir agora. Cada produto aparece uma vez, com um campo para a geladeira e outro para a parte seca. Os locais em que o produto já está cadastrado precisam ser preenchidos (use Zerou se não houver); o outro local é opcional.</p>' +
      '<div class="stock-form-grid stock-vistoria-filtros">' +
      '<div><label for="filtro-inicio-categoria">Tipo</label><select id="filtro-inicio-categoria">' + opcoesSelect("categoria", "Todos os tipos") + '</select></div>' +
      '<div><label for="filtro-inicio-embalagem">Embalagem</label><select id="filtro-inicio-embalagem">' + opcoesSelect("embalagem", "Todas as embalagens") + '</select></div></div>' +
      '<p class="legenda">Exemplo: Refrigerante + Lata. A contagem e a revisão vão considerar apenas esse grupo.</p>' +
      '<button type="button" class="btn" id="btn-iniciar">Iniciar contagem deste grupo</button>';
    document.getElementById("btn-iniciar").addEventListener("click", iniciarSessao);
    return;
  }
  const produtosLocais = produtosDaVistoria();
  const contados = new Set(contagensDaVistoria().map(c => c.produtoId)).size;
  const focoSessao = [sessaoAtual.categoriaFiltro, sessaoAtual.embalagemFiltro].filter(Boolean).join(" · ") || "Todos os produtos cadastrados";
  painelSessao.innerHTML = '<h2>Etapa de contagem</h2>' +
    '<p class="legenda">Foco: <strong>' + esc(focoSessao) + '</strong> · Iniciada em ' + formatarDataHora(sessaoAtual.createdAt) + ' · ' + contados + ' de ' + produtosLocais.length + ' apresentações com alguma contagem.</p>' +
    '<p><span class="selo ' + (sessaoAtual.status === "aguardando_revisao" ? "selo--atencao" : "selo--normal") + '">' + (sessaoAtual.status === "aguardando_revisao" ? "Aguardando revisão" : "Em andamento") + '</span></p>';
  if (sessaoAtual.status === "aguardando_revisao") {
    painelRevisao.hidden = false;
    painelSessao.insertAdjacentHTML("beforeend", '<button type="button" class="btn btn-secundario" id="btn-abrir-revisao">Ver revisão</button>');
    document.getElementById("btn-abrir-revisao").addEventListener("click", () => painelRevisao.scrollIntoView({behavior:"smooth",block:"start"}));
    renderizarRevisao();
  } else {
    secaoContagem.hidden = false;
    painelSessao.insertAdjacentHTML("beforeend", '<button type="button" class="btn btn-secundario" id="btn-retomar">Continuar contando</button>');
    document.getElementById("btn-retomar").addEventListener("click", () => secaoContagem.scrollIntoView({behavior:"smooth",block:"start"}));
  }
}

async function iniciarSessao() {
  const btn = document.getElementById("btn-iniciar");
  btn.disabled = true;
  try {
    const now = Timestamp.now();
    const categoriaFiltro = document.getElementById("filtro-inicio-categoria")?.value || "";
    const embalagemFiltro = document.getElementById("filtro-inicio-embalagem")?.value || "";
    const ref = await addDoc(collection(db, "vistoriasEstoque"), {
      estabelecimentoId: estabelecimentoAtual.id, local:LOCAL_SESSAO, status:"em_andamento",
      categoriaFiltro, embalagemFiltro,
      criadaPor:usuarioAtual?.uid || null, criadaEm:serverTimestamp(), createdAt:now, updatedAt:serverTimestamp()
    });
    sessaoAtual = { id:ref.id, estabelecimentoId:estabelecimentoAtual.id, local:LOCAL_SESSAO, status:"em_andamento",
      categoriaFiltro, embalagemFiltro, createdAt:now, updatedAt:now };
    sessoes.push(sessaoAtual);
    contagens = {};
    renderizarTudo();
  } catch (erro) {
    console.error(erro);
    mostrarToast("Não foi possível iniciar esta etapa.", "erro");
    btn.disabled = false;
  }
}

function renderizarLista() {
  if (!sessoesDisponiveis || (sessaoAtual && !contagensDisponiveis)) {
    lista.innerHTML = '<p class="mensagem-vazio">Contagem bloqueada enquanto não for possível confirmar a leitura dos dados já salvos.</p>';
    return;
  }
  if (!sessaoAtual || sessaoAtual.status !== "em_andamento") {
    lista.innerHTML = '<p class="mensagem-vazio">Inicie ou retome uma vistoria para contar produtos.</p>';
    return;
  }
  const busca = normalizarBusca(campoBusca.value);
  const todosAtivos = produtos.filter(p => p.ativo !== false);
  const doGrupo = produtosDaVistoria();
  const corresponde = p => !busca || normalizarBusca(textoBuscaProduto(p)).includes(busca);
  const visiveis = doGrupo.filter(corresponde);
  lista.innerHTML = "";
  if (!visiveis.length) {
    const encontradosNoCatalogo = todosAtivos.filter(corresponde);
    const foraDoGrupo = encontradosNoCatalogo.filter(p => !doGrupo.some(item => item.id === p.id));
    const inativos = produtos.filter(p => p.ativo === false && corresponde(p));
    if (foraDoGrupo.length) {
      const nomes = foraDoGrupo.slice(0, 8).map(p => nomeApresentacao(p)).join(" · ");
      lista.insertAdjacentHTML("beforeend",
        '<div class="mensagem-vazio"><strong>O produto está cadastrado, mas fora desta etapa.</strong>' +
        '<p>Esta contagem foi iniciada com filtros de categoria ou embalagem. Produto(s) encontrado(s): ' + esc(nomes) + '.</p>' +
        '<p>Para contar esse produto, finalize esta etapa e inicie outra escolhendo a categoria e a embalagem correspondentes.</p></div>');
      return;
    }
    if (inativos.length) {
      lista.insertAdjacentHTML("beforeend",
        '<div class="mensagem-vazio"><strong>Produto encontrado, mas está inativo no cadastro.</strong>' +
        '<p>Ative o produto na aba Produtos para incluí-lo em uma nova contagem.</p></div>');
      return;
    }
    lista.insertAdjacentHTML("beforeend",
      '<p class="mensagem-vazio">Nenhum produto corresponde à busca no cadastro deste estabelecimento. Confira o nome, marca, categoria, variante, embalagem ou código de barras; ou use o cadastro rápido abaixo.</p>');
    return;
  }
  visiveis.forEach(p => {
    const old = estoqueMap[p.id] || {geladeira:0,seco:0};
    const faltam = LOCAIS.filter(l => produtoEstaNoLocal(p, l) && !contagens[chaveContagem(p.id, l)]);
    const contouAlgum = LOCAIS.some(l => contagens[chaveContagem(p.id, l)]);
    const selo = faltam.length ? ["selo--sem-validade","Pendente"] : (contouAlgum ? ["selo--normal","Contado"] : ["selo--sem-validade","Opcional"]);
    const blocoLocal = local => {
      const count = contagens[chaveContagem(p.id, local)];
      const idCampo = "q-" + p.id + "-" + local;
      return '<div class="stock-item-meta"><strong>' + esc(ROTULO_LOCAL[local]) + '</strong> · saldo anterior: ' + numero(old[local]) + (produtoEstaNoLocal(p, local) ? "" : " · opcional") + '</div>' +
        '<div class="stock-item-controls"><label for="' + esc(idCampo) + '">Quantidade física</label><input id="' + esc(idCampo) + '" type="number" min="0" step="1" inputmode="numeric" value="' + (count ? numero(count.quantidade) : '') + '" placeholder="Não contado" /><button type="button" class="btn stock-save-count" data-id="' + esc(p.id) + '" data-local="' + local + '">' + (count ? "Atualizar contagem" : "Salvar contagem") + '</button><button type="button" class="btn-secundario stock-zero-count" data-id="' + esc(p.id) + '" data-local="' + local + '">Zerou</button></div>';
    };
    const row = document.createElement("article");
    row.className = "stock-item" + (contouAlgum ? " stock-item--contado" : "");
    row.innerHTML = '<div class="stock-item-head"><div><strong>' + esc(nomeApresentacao(p)) + '</strong><small>' + esc(p.categoria || "Sem categoria") + (p.estoqueMinimo != null ? ' · Mínimo: ' + numero(p.estoqueMinimo) : '') + '</small></div><span class="selo ' + selo[0] + '">' + selo[1] + '</span></div>' +
      LOCAIS.map(blocoLocal).join("") +
      '<button type="button" class="btn-texto stock-entry-toggle" data-id="' + esc(p.id) + '">Registrar entrada (+)</button>' +
      '<div class="stock-entry-form" data-form-id="' + esc(p.id) + '" hidden><label>Local da entrada</label><select class="stock-entry-local"><option value="geladeira">Geladeira</option><option value="seco">Parte seca</option></select><label>Quantidade recebida</label><input class="stock-entry-q" type="number" min="1" step="1" inputmode="numeric" placeholder="Ex.: 12" /><label>Vencimento (opcional)</label><input class="stock-entry-date" type="date" /><button type="button" class="btn stock-entry-save" data-id="' + esc(p.id) + '">Salvar entrada</button></div>';
    lista.appendChild(row);
  });
  lista.querySelectorAll(".stock-save-count").forEach(btn => btn.addEventListener("click", () => salvarContagem(btn.dataset.id, btn.dataset.local, btn)));
  lista.querySelectorAll(".stock-zero-count").forEach(btn => btn.addEventListener("click", () => salvarContagem(btn.dataset.id, btn.dataset.local, btn, 0)));
  lista.querySelectorAll(".stock-entry-toggle").forEach(btn => btn.addEventListener("click", () => {
    const form = lista.querySelector('[data-form-id="' + btn.dataset.id + '"]');
    form.hidden = !form.hidden;
    if (!form.hidden) form.querySelector(".stock-entry-q").focus();
  }));
  lista.querySelectorAll(".stock-entry-save").forEach(btn => btn.addEventListener("click", () => salvarEntradaDaLinha(btn.dataset.id, btn)));
}

async function salvarContagem(produtoId, local, botao, quantidadeForcada = null) {
  const produto = produtos.find(p => p.id === produtoId);
  const input = document.getElementById("q-" + produtoId + "-" + local);
  const valorInformado = quantidadeForcada === null ? input?.value : quantidadeForcada;
  if (!produto || valorInformado === "" || !Number.isInteger(Number(valorInformado)) || Number(valorInformado) < 0) {
    mostrarToast("Informe uma quantidade inteira igual ou maior que zero.", "erro");
    input?.focus();
    return;
  }
  const quantidadeContada = Number(valorInformado);
  botao.disabled = true;
  const original = botao.textContent;
  botao.textContent = "Salvando…";
  const contadoEm = Timestamp.now();
  const id = sessaoAtual.id + "_" + produtoId + "_" + local;
  try {
    await setDoc(doc(db, "contagensEstoque", id), {
      estabelecimentoId:estabelecimentoAtual.id, sessaoId:sessaoAtual.id, produtoId,
      produtoNome:nomeApresentacao(produto), local, quantidade:quantidadeContada,
      contadoEm, contadoPor:usuarioAtual?.uid || null, atualizadoEm:serverTimestamp()
    });
    await updateDoc(doc(db, "vistoriasEstoque", sessaoAtual.id), {updatedAt:serverTimestamp(), status:"em_andamento"});
    contagens[chaveContagem(produtoId, local)] = {id, estabelecimentoId:estabelecimentoAtual.id, sessaoId:sessaoAtual.id, produtoId, produtoNome:nomeApresentacao(produto), local, quantidade:quantidadeContada, contadoEm};
    sessaoAtual.status = "em_andamento";
    mostrarToast("Contagem salva. Você pode continuar depois.", "ok");
    renderizarTudo();
  } catch (erro) {
    console.error(erro);
    mostrarToast("A contagem não foi salva. Verifique a conexão e tente novamente.", "erro");
    botao.disabled = false;
    botao.textContent = original;
  }
}

document.getElementById("btn-revisar").addEventListener("click", async () => {
  if (!sessaoAtual) { mostrarToast("Inicie uma vistoria antes de revisar.", "erro"); return; }
  if (!produtosDaVistoria().length) { mostrarToast("Não há produtos ativos cadastrados. Cadastre produtos na aba Produtos.", "erro"); return; }
  if (!contagensDaVistoria().length) { mostrarToast("Conte ao menos um produto antes de revisar.", "erro"); return; }
  const pendentes = contagensPendentes();
  if (pendentes.length) {
    mostrarToast("Ainda faltam " + pendentes.length + " contagem(ns). Conte a quantidade ou use Zerou: " + descreverPendentes(pendentes, 3), "erro");
    return;
  }
  try {
    await updateDoc(doc(db,"vistoriasEstoque",sessaoAtual.id), {status:"aguardando_revisao", updatedAt:serverTimestamp()});
    sessaoAtual.status = "aguardando_revisao";
    renderizarTudo();
  } catch (erro) {
    console.error(erro);
    mostrarToast("Não foi possível abrir a revisão desta etapa.", "erro");
  }
});

document.getElementById("btn-voltar-contagem").addEventListener("click", async () => {
  if (!sessaoAtual) return;
  try {
    await updateDoc(doc(db,"vistoriasEstoque",sessaoAtual.id), {status:"em_andamento",updatedAt:serverTimestamp()});
    sessaoAtual.status = "em_andamento";
    renderizarTudo();
  } catch (erro) { console.error(erro); mostrarToast("Não foi possível retomar a contagem.", "erro"); }
});

function renderizarRevisao() {
  if (!sessaoAtual) return;
  const itens = contagensDaVistoria();
  const pendentes = contagensPendentes();
  document.getElementById("texto-revisao").textContent = "Confira as quantidades. Os locais em que o produto já está cadastrado precisam ter contagem explícita (use Zerou quando não houver unidades); o outro local só entra se você contou.";
  const box = document.getElementById("resumo-revisao");
  box.innerHTML = '<div class="stock-review-stats"><strong>' + itens.length + ' contagens</strong><strong>' + pendentes.length + ' pendentes</strong><strong>' + itens.filter(c => numero(c.quantidade) === 0).length + ' com zero</strong></div>';
  itens.sort((a,b) => String(a.produtoNome).localeCompare(String(b.produtoNome),"pt-BR") || a.local.localeCompare(b.local)).forEach(c => {
    const antigo = numero((estoqueMap[c.produtoId] || {})[c.local]);
    const div = document.createElement("div");
    div.className = "stock-review-row";
    const diferenca = numero(c.quantidade)-antigo;
    div.innerHTML = '<span><strong>' + esc(c.produtoNome) + ' · ' + esc(ROTULO_LOCAL[c.local]) + '</strong><small>Anterior: ' + antigo + ' · Contado: ' + numero(c.quantidade) + '</small></span><strong>' + (diferenca > 0 ? "+" : "") + diferenca + '</strong>';
    box.appendChild(div);
  });
  if (pendentes.length) {
    const p = document.createElement("p");
    p.className = "aviso-erro";
    p.textContent = "Ainda não contados: " + descreverPendentes(pendentes, 50) + ". Volte à contagem e informe a quantidade ou use Zerou.";
    box.appendChild(p);
  }
}

document.getElementById("btn-finalizar").addEventListener("click", finalizarSessao);

async function finalizarSessao() {
  if (!sessaoAtual || sessaoAtual.status !== "aguardando_revisao") return;
  if (!movimentosDisponiveis) {
    mostrarToast("Não é seguro finalizar sem consultar o histórico de movimentos. Atualize a página e tente novamente.", "erro");
    return;
  }
  const itens = contagensDaVistoria();
  const pendentes = contagensPendentes();
  if (!itens.length) { mostrarToast("Nenhum produto foi contado nesta vistoria.", "erro"); return; }
  if (pendentes.length) { mostrarToast("Não é possível finalizar: ainda faltam " + pendentes.length + " contagem(ns) obrigatória(s).", "erro"); return; }
  if (!window.confirm("Aplicar " + itens.length + " contagens aos saldos de estoque?")) return;
  const botao = document.getElementById("btn-finalizar");
  botao.disabled = true;
  botao.textContent = "Aplicando…";
  try {
    const snap = await getDocs(query(collection(db,"movimentosEstoque"),where("estabelecimentoId","==",estabelecimentoAtual.id)));
    const movimentosJaAplicados = new Set(snap.docs.map(d => d.id));
    const freshMovs = snap.docs.map(d => d.data());
    // Cada contagem usa um ID determinístico (sessão + produto + local) para a aplicação.
    // Se um lote anterior já foi confirmado, ele não pode ser aplicado outra vez.
    const itensPendentes = itens.filter(c => !movimentosJaAplicados.has(sessaoAtual.id + "_" + c.produtoId + "_" + c.local));
    const plano = itensPendentes.map(c => {
      const contagemMs = dataMillis(c.contadoEm);
      const posteriores = freshMovs.filter(m => m.produtoId === c.produtoId && dataMillis(m.registradoEm) > contagemMs && m.local === c.local && ["entrada","perda","vencido","ajuste","venda","transferencia_saida","transferencia_entrada"].includes(m.tipo));
      const delta = posteriores.reduce((sum,m) => sum + numero(m.delta),0);
      return {...c, deltaPosterior:delta, quantidadeFinal:numero(c.quantidade)+delta};
    });
    const impossiveis = plano.filter(c => c.quantidadeFinal < 0);
    if (impossiveis.length) throw new Error("Há perdas posteriores maiores que a quantidade contada para: " + impossiveis.map(c=>c.produtoNome + " (" + ROTULO_LOCAL[c.local].toLowerCase() + ")").join(", ") + ". Reconfira esses itens.");
    for (let i=0; i<plano.length; i+=15) {
      const batch = writeBatch(db);
      plano.slice(i,i+15).forEach(c => {
        const atual = estoqueMap[c.produtoId] || {geladeira:0,seco:0};
        const ultimaAtual = dataMillis(atual.ultimaContagemEm);
        const ultimaContagem = ultimaAtual > dataMillis(c.contadoEm) ? atual.ultimaContagemEm : c.contadoEm;
        batch.set(doc(db,"estoque",c.produtoId), {
          estabelecimentoId:estabelecimentoAtual.id, produtoId:c.produtoId, produtoNome:c.produtoNome,
          [c.local]:c.quantidadeFinal, ultimaContagemEm:ultimaContagem, atualizadoEm:serverTimestamp()
        }, {merge:true});
        // ID determinístico: se o lote de saldo for salvo e a atualização da sessão
        // falhar, uma nova tentativa sobrescreve o mesmo movimento em vez de duplicá-lo.
        batch.set(doc(db,"movimentosEstoque", sessaoAtual.id + "_" + c.produtoId + "_" + c.local), {
          estabelecimentoId:estabelecimentoAtual.id, produtoId:c.produtoId, produtoNome:c.produtoNome,
          local:c.local, tipo:"contagem", delta:c.quantidadeFinal-numero(atual[c.local]),
          quantidadeContada:numero(c.quantidade), deltaMovimentacoesPosteriores:c.deltaPosterior,
          sessaoId:sessaoAtual.id, origem:"vistoria-estoque", registradoEm:serverTimestamp()
        });
      });
      await batch.commit();
    }
    // Produto contado com saldo num local que ainda não estava no cadastro passa a
    // constar nele (aparece nos gráficos e saldos desse local). As atualizações de
    // um mesmo produto são reunidas para não sobrescrever uma à outra.
    const locaisNovos = new Map();
    plano.forEach(c => {
      const produtoContado = produtos.find(pr => pr.id === c.produtoId);
      if (produtoContado && c.quantidadeFinal > 0 && !produtoEstaNoLocal(produtoContado, c.local)) {
        if (!locaisNovos.has(c.produtoId)) locaisNovos.set(c.produtoId, new Set());
        locaisNovos.get(c.produtoId).add(c.local);
      }
    });
    const idsProdutosAtualizar = [...locaisNovos.keys()];
    for (let i=0; i<idsProdutosAtualizar.length; i+=150) {
      const batchProdutos = writeBatch(db);
      idsProdutosAtualizar.slice(i,i+150).forEach(id => {
        const produtoContado = produtos.find(pr => pr.id === id);
        const locaisAtuais = Array.isArray(produtoContado.locaisEstoque) && produtoContado.locaisEstoque.length
          ? produtoContado.locaisEstoque
          : [produtoContado.localEstoque].filter(l => LOCAIS.includes(l));
        const novos = [...locaisNovos.get(id)];
        const dadosLocal = { locaisEstoque:[...new Set([...locaisAtuais, ...novos])], atualizadoEm:serverTimestamp() };
        if (!LOCAIS.includes(produtoContado.localEstoque)) dadosLocal.localEstoque = novos[0];
        batchProdutos.update(doc(db,"produtos",id), dadosLocal);
      });
      await batchProdutos.commit();
    }
    await updateDoc(doc(db,"vistoriasEstoque",sessaoAtual.id), {status:"finalizada",finalizadaEm:serverTimestamp(),updatedAt:serverTimestamp(),quantidadeItensContados:itens.length});
    mostrarToast("Etapa salva e saldos atualizados. Você já pode contar outro grupo.", "ok");
    await carregarTudo();
  } catch (erro) {
    console.error(erro);
    mostrarToast(erro.message && erro.message.startsWith("Há perdas posteriores") ? erro.message : "Não foi possível finalizar. Revise a conexão e tente novamente; a vistoria continuará disponível.", "erro");
  } finally {
    botao.disabled = false;
    botao.textContent = "Aplicar esta etapa ao estoque";
  }
}

document.getElementById("form-novo-produto-estoque").addEventListener("submit", async e => {
  e.preventDefault();
  const nome = document.getElementById("np-nome").value.trim();
  if (!nome) return;
  const minimoEl = document.getElementById("np-estoque-minimo");
  const minimoTexto = minimoEl.value.trim();
  if (minimoTexto !== "" && (!Number.isInteger(Number(minimoTexto)) || Number(minimoTexto) < 0)) {
    mostrarToast("O estoque mínimo deve ser um número inteiro igual ou maior que zero.", "erro");
    minimoEl.focus();
    return;
  }
  const localProduto = document.getElementById("np-local-estoque").value;
  if (!["geladeira","seco"].includes(localProduto)) {
    mostrarToast("Escolha o local deste produto.", "erro");
    document.getElementById("np-local-estoque").focus();
    return;
  }
  const dados = {
    estabelecimentoId:estabelecimentoAtual.id, nome,
    marca:document.getElementById("np-marca").value.trim(),
    categoria:document.getElementById("np-categoria").value,
    variante:document.getElementById("np-variante").value.trim(),
    embalagem:document.getElementById("np-embalagem").value,
    volume:document.getElementById("np-volume").value.trim(),
    codigoBarras:document.getElementById("np-codigo").value.trim(),
    precoCusto:0, precoVenda:0, ativo:true,
    localEstoque:localProduto,
    locaisEstoque:document.getElementById("np-outro-local").checked
      ? ["geladeira","seco"]
      : [localProduto],
    ...(minimoTexto !== "" ? { estoqueMinimo:Number(minimoTexto) } : {})
  };
  const chave = [dados.nome,dados.marca,dados.variante,dados.embalagem,dados.volume].join("|").toLocaleLowerCase("pt-BR");
  const duplicado = produtos.find(p => [p.nome,p.marca||"",p.variante||"",p.embalagem||"",p.volume||""].join("|").toLocaleLowerCase("pt-BR") === chave);
  if (duplicado) { mostrarToast("Este produto/apresentação já está cadastrado.", "erro"); return; }
  // O Caixa recusa a venda quando um código de barras pertence a mais de um produto.
  if (dados.codigoBarras) {
    const mesmoCodigo = produtos.find(p => String(p.codigoBarras || "").trim() === dados.codigoBarras);
    if (mesmoCodigo) { mostrarToast("Este código de barras já está em \"" + nomeApresentacao(mesmoCodigo) + "\".", "erro"); return; }
  }
  const botao = e.submitter;
  botao.disabled = true;
  try {
    const ref = await addDoc(collection(db,"produtos"),dados);
    produtos.push({id:ref.id,...dados});
    produtos.sort((a,b) => nomeApresentacao(a).localeCompare(nomeApresentacao(b),"pt-BR"));
    e.target.reset();
    campoBusca.value = "";
    renderizarLista();
    preencherFiltrosListaWhatsApp();
    mostrarToast("Produto cadastrado. Agora informe a quantidade física.", "ok");
    document.getElementById("q-"+ref.id+"-"+localProduto)?.focus();
  } catch (erro) {
    console.error(erro);
    mostrarToast("Não foi possível cadastrar o produto.", "erro");
  } finally { botao.disabled = false; }
});

async function salvarEntradaDaLinha(produtoId, botao) {
  const form = lista.querySelector('[data-form-id="' + produtoId + '"]');
  const quantidade = Number(form.querySelector(".stock-entry-q").value);
  const vencimento = form.querySelector(".stock-entry-date").value;
  const localEntrada = form.querySelector(".stock-entry-local").value;
  const produto = produtos.find(p => p.id === produtoId);
  if (!produto || !Number.isInteger(quantidade) || quantidade < 1) {
    mostrarToast("Informe uma quantidade recebida inteira maior que zero.", "erro");
    return;
  }
  botao.disabled = true;
  try {
    await registrarEntrada(produto, quantidade, vencimento, localEntrada);
    mostrarToast("Entrada de " + quantidade + " unidades registrada em " + ROTULO_LOCAL[localEntrada] + ".", "ok");
    renderizarTudo();
  } catch (erro) {
    console.error(erro);
    mostrarToast("Não foi possível registrar a entrada.", "erro");
    botao.disabled = false;
  }
}

async function registrarEntrada(produto, quantidade, dataVencimento, local) {
  const batch = writeBatch(db);
  const atual = estoqueMap[produto.id] || {geladeira:0,seco:0};
  batch.set(doc(db,"estoque",produto.id), {
    estabelecimentoId:estabelecimentoAtual.id, produtoId:produto.id, produtoNome:nomeApresentacao(produto),
    [local]:increment(quantidade), atualizadoEm:serverTimestamp()
  }, {merge:true});
  batch.set(doc(collection(db,"movimentosEstoque")), {
    estabelecimentoId:estabelecimentoAtual.id, produtoId:produto.id, produtoNome:nomeApresentacao(produto),
    local:local, tipo:"entrada", delta:quantidade, quantidade, origem:"estoque", registradoEm:serverTimestamp()
  });
  if (dataVencimento) {
    batch.set(doc(collection(db,"lotes")), {
      estabelecimentoId:estabelecimentoAtual.id, produtoId:produto.id, produtoNome:produto.nome,
      precoCusto:produto.precoCusto ?? 0, diasAlerta:produto.diasAlerta ?? null, quantidade,
      local:CAMPO_LOTE[local], dataVencimento, promocaoAtiva:false, precoPromocional:null
    });
  }
  await batch.commit();
  estoqueMap[produto.id] = {...atual,[local]:atual[local]+quantidade};
}

async function prepararImportacao() {
  const painel = document.getElementById("painel-importacao");
  const snap = await getDocs(query(collection(db,"lotes"),where("estabelecimentoId","==",estabelecimentoAtual.id)));
  const candidatos = snap.docs.map(d=>({id:d.id,...d.data()})).filter(l=>!l.dataVencimento && !l.importadoParaEstoque && !l.encerrado && Number(l.quantidade) > 0 && l.produtoId);
  const porProduto = {};
  candidatos.forEach(l=>{
    if (!porProduto[l.produtoId]) porProduto[l.produtoId]={produtoId:l.produtoId,nome:l.produtoNome||produtos.find(p=>p.id===l.produtoId)?.nome||"(sem nome)",geladeira:0,seco:0,loteIds:[]};
    const item=porProduto[l.produtoId];
    if (l.local==="Geladeira") item.geladeira+=numero(l.quantidade); else item.seco+=numero(l.quantidade);
    item.loteIds.push(l.id);
  });
  const itens=Object.values(porProduto).filter(i=>!estoqueMap[i.produtoId]);
  if (!itens.length) { painel.hidden=true; planoImportacao=null; return; }
  planoImportacao=itens;
  document.getElementById("texto-importacao").textContent="Foram encontrados lotes sem vencimento e ainda não importados. Confira antes de transformá-los em saldo inicial.";
  document.getElementById("conferencia-importacao").innerHTML=itens.map(i=>'<div class="linha-estoque"><div class="linha-estoque-nome">'+esc(i.nome)+'</div><div class="linha-estoque-qtd">Geladeira '+i.geladeira+' · Parte seca '+i.seco+'</div></div>').join("");
  painel.hidden=false;
}

document.getElementById("btn-confirmar-importacao").addEventListener("click",async e=>{
  if(!planoImportacao?.length)return;
  const botao=e.currentTarget;botao.disabled=true;
  try{
    for(let i=0;i<planoImportacao.length;i+=15){
      const batch=writeBatch(db);
      planoImportacao.slice(i,i+15).forEach(item=>{
        batch.set(doc(db,"estoque",item.produtoId),{estabelecimentoId:estabelecimentoAtual.id,produtoId:item.produtoId,produtoNome:item.nome,geladeira:item.geladeira,seco:item.seco,atualizadoEm:serverTimestamp()},{merge:true});
        batch.set(doc(collection(db,"movimentosEstoque")),{estabelecimentoId:estabelecimentoAtual.id,produtoId:item.produtoId,produtoNome:item.nome,local:"ambos",tipo:"importacao",geladeira:item.geladeira,seco:item.seco,origem:"estoque",registradoEm:serverTimestamp()});
        item.loteIds.forEach(id=>batch.update(doc(db,"lotes",id),{importadoParaEstoque:true}));
      });
      await batch.commit();
    }
    mostrarToast("Importação concluída.","ok");
    await carregarTudo();
  }catch(erro){console.error(erro);mostrarToast("A importação falhou. Confira a conexão e tente novamente.","erro");}
  finally{botao.disabled=false;}
});
