import { db } from "./firebase-config.js";
import { protegerPagina, sair } from "./auth-guard.js";
import { formatarMoeda, formatarData, formatarValorOuAviso } from "./status.js";
import {
  collection,
  query,
  where,
  orderBy,
  getDocs,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

document.getElementById("link-sair").addEventListener("click", (e) => {
  e.preventDefault();
  sair();
});

function escapeHtml(valor) {
  return String(valor ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

protegerPagina(async ({ estabelecimento }) => {
  document.getElementById("nome-estabelecimento").textContent = estabelecimento.nome;
  await carregar(estabelecimento.id);
});

async function carregar(estabelecimentoId) {
  const container = document.getElementById("lista-perdas");

  let snap;
  try {
    snap = await getDocs(
      query(
        collection(db, "saidas"),
        where("estabelecimentoId", "==", estabelecimentoId),
        where("motivo", "==", "vencido"),
        orderBy("registradoEm", "desc")
      )
    );
  } catch (erro) {
    // Sem o índice composto (estabelecimentoId + registradoEm) publicado,
    // a consulta ordenada falha. Faz um fallback sem ordenação em vez de
    // travar a tela — e ordena no cliente.
    console.warn("Consulta ordenada falhou, tentando sem orderBy:", erro);
    snap = await getDocs(query(collection(db, "saidas"), where("estabelecimentoId", "==", estabelecimentoId), where("motivo", "==", "vencido")));
  }

  const perdas = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => {
      const dataA = a.registradoEm?.toDate ? a.registradoEm.toDate() : new Date(0);
      const dataB = b.registradoEm?.toDate ? b.registradoEm.toDate() : new Date(0);
      return dataB - dataA;
    });

  // Filtro de período: o total do histórico inteiro não diz se as perdas estão
  // melhorando; por padrão mostra o mês corrente.
  const seletor = document.createElement("div");
  seletor.className = "barra-ordenacao";
  seletor.innerHTML =
    '<label for="perdas-periodo">Período</label>' +
    '<select id="perdas-periodo">' +
    '<option value="mes">Este mês</option>' +
    '<option value="30">Últimos 30 dias</option>' +
    '<option value="tudo">Todo o histórico</option>' +
    '</select>';
  container.parentElement.insertBefore(seletor, container);

  function dentroDoPeriodo(p, periodo) {
    if (periodo === "tudo") return true;
    const data = p.registradoEm?.toDate ? p.registradoEm.toDate() : null;
    if (!data) return false;
    const agora = new Date();
    const inicio = periodo === "mes"
      ? new Date(agora.getFullYear(), agora.getMonth(), 1)
      : new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() - 29);
    return data >= inicio;
  }

  function renderizar() {
    const periodo = document.getElementById("perdas-periodo").value;
    const termo = String(document.getElementById("perdas-busca").value || "").trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
    const semAcento = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
    const visiveis = perdas.filter((p) => dentroDoPeriodo(p, periodo) && (!termo || semAcento(p.produtoNome).includes(termo)));

    const total = visiveis.reduce((soma, p) => soma + (Number(p.valor) || (Number(p.quantidade) || 0) * (Number(p.precoCusto) || 0)), 0);
    document.getElementById("total-perdido").textContent = formatarMoeda(total);

    container.innerHTML = "";

    if (visiveis.length === 0) {
      container.innerHTML = '<p class="mensagem-vazio">Nenhuma perda registrada neste período.</p>';
      return;
    }

    visiveis.forEach((p) => {
      const data = p.registradoEm?.toDate ? p.registradoEm.toDate() : null;
      const dataTexto = data ? data.toLocaleDateString("pt-BR") : "—";
      const validade = p.dataVencimentoOriginal ? `vencia em ${escapeHtml(formatarData(p.dataVencimentoOriginal))}` : "sem validade cadastrada";

      const div = document.createElement("div");
      div.className = "lote lote--vencido";
      div.innerHTML = `
        <div class="lote-info">
          <div class="lote-produto">${escapeHtml(p.produtoNome)}</div>
          <div class="lote-meta">${escapeHtml(p.local || "—")} · ${Number(p.quantidade) || 0} un. · ${validade}</div>
        </div>
        <div class="lote-dados">
          <div class="lote-dias lote-dias--vencido">${formatarValorOuAviso(p.quantidade, p.precoCusto)}</div>
          <div class="lote-valor">registrado em ${dataTexto}</div>
        </div>
      `;
      container.appendChild(div);
    });
  }

  document.getElementById("perdas-periodo").addEventListener("change", renderizar);
  document.getElementById("perdas-busca").addEventListener("input", renderizar);
  renderizar();
}
