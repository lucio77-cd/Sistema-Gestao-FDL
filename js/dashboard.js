import { db } from "./firebase-config.js";
import { protegerPagina } from "./auth-guard.js";
import { iniciarNavegacao } from "./nav.js";
import { calcularStatus, formatarDiasRestantes, seloHtml, escapeHtml } from "./status.js";
import { collection, query, where, getDocs } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

iniciarNavegacao();
const $ = id => document.getElementById(id);
const dataPt = value => value ? value.split("-").reverse().join("/") : "Sem data";

protegerPagina(async ({ estabelecimento }) => {
  try {
    $("nome-estabelecimento").textContent = estabelecimento.nome;
    const [bebidasSnap, prateleiraSnap] = await Promise.all([
      getDocs(query(collection(db, "lotes"), where("estabelecimentoId", "==", estabelecimento.id))),
      getDocs(query(collection(db, "docesValidade"), where("estabelecimentoId", "==", estabelecimento.id)))
    ]);
    const padrao = Number(estabelecimento.diasAlertaPadrao ?? 3);
    const itens = [];
    bebidasSnap.docs.filter(d => !d.data().encerrado && Number(d.data().quantidade) > 0).forEach(d => {
      const x = d.data();
      if (!x.dataVencimento) return;
      const s = calcularStatus(x.dataVencimento, Number(x.diasAlerta ?? padrao), false);
      itens.push({ id: d.id, nome: x.produtoNome || "Bebida", tipo: "Bebida", quantidade: x.quantidade, data: x.dataVencimento, local: x.local, status: s.status, dias: s.diasRestantes, url: "bebidas.html" });
    });
    prateleiraSnap.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(x => x.ativo !== false && x.tipoControle !== "padaria")
      .forEach(x => {
        if (!x.dataVencimento) return;
        const s = calcularStatus(x.dataVencimento, padrao, false);
        itens.push({ id: x.id, nome: x.nome || "Produto", tipo: "Prateleira", quantidade: x.quantidade, data: x.dataVencimento, status: s.status, dias: s.diasRestantes, url: "validade-doces.html" });
      });
    itens.sort((a, b) => a.data.localeCompare(b.data));
    const ativos = itens.length;
    const vencidos = itens.filter(x => x.status === "vencido").length;
    const atencao = itens.filter(x => x.status === "atencao").length;
    $("resumo-total").textContent = String(ativos);
    $("resumo-atencao").textContent = String(atencao);
    $("resumo-vencidos").textContent = String(vencidos);
    const relevantes = itens.filter(x => x.status === "vencido" || x.status === "atencao" || x.status === "promocao");
    const alvo = $("painel-vencimentos");
    if (!relevantes.length) {
      alvo.innerHTML = '<p class="mensagem-vazio">Nenhum produto vencido ou próximo do vencimento. Tudo em dia!</p>';
      return;
    }
    alvo.innerHTML = relevantes.map(x => `<a class="lote lote-link lote--${x.status}" href="${x.url}">
      <div class="lote-info"><div class="lote-produto">${escapeHtml(x.nome)} ${seloHtml(x.status)}</div>
      <div class="lote-meta">${escapeHtml(x.tipo)} · ${Number(x.quantidade) || 0} un. ${x.local ? "· " + escapeHtml(x.local) : ""}</div></div>
      <div class="lote-dados"><div class="lote-dias lote-dias--${x.status}">${formatarDiasRestantes(x.dias)}</div><div class="lote-meta">Vence: ${dataPt(x.data)}</div></div>
    </a>`).join("");
  } catch (erro) {
    console.error("Falha ao carregar painel de validades:", erro);
    $("painel-vencimentos").innerHTML = '<p class="mensagem-vazio">Não foi possível carregar as validades. Confira as permissões do Firestore.</p>';
  }
});
