// Regras de status de um lote, compartilhadas por todas as telas.

export function hojeSemHora() {
  const h = new Date();
  h.setHours(0, 0, 0, 0);
  return h;
}

/**
 * Um lote só conta como estoque ativo se não foi encerrado (vendido, vencido ou
 * excluído na vistoria), não foi importado para o saldo consolidado e ainda tem
 * quantidade. Lotes encerrados continuam no banco como histórico, mas não devem
 * aparecer em telas operacionais (Início, Promoções, Gerente).
 */
export function loteAtivo(lote) {
  return !lote.importadoParaEstoque && !lote.encerrado && Number(lote.quantidade) > 0;
}

/**
 * Antecedência de alerta de um lote. Ordem única para todas as telas:
 * valor do próprio lote, depois do produto, depois o padrão do estabelecimento.
 */
export function diasAlertaDoLote(lote, produto, padrao) {
  return (lote.diasAlerta ?? produto?.diasAlerta) ?? padrao;
}

/**
 * Calcula quantos dias faltam para o vencimento e em qual status o lote se encontra.
 * @param {string} dataVencimento - formato "AAAA-MM-DD"
 * @param {number} diasAlerta - antecedência configurada para avisar
 * @param {boolean} promocaoAtiva
 */
export function calcularStatus(dataVencimento, diasAlerta, promocaoAtiva) {
  // Lote sem data (ex: contagem de estoque seco onde a validade não é
  // controlada) nunca entra em alerta de vencimento — só existe pra contar
  // quantidade.
  if (!dataVencimento) {
    return { diasRestantes: null, status: "sem-validade" };
  }

  const hoje = hojeSemHora();
  const vencimento = new Date(dataVencimento + "T00:00:00");
  const diffMs = vencimento - hoje;
  const diasRestantes = Math.round(diffMs / 86400000);

  let status = "normal";
  if (diasRestantes < 0) status = "vencido";
  else if (diasRestantes <= diasAlerta) status = "atencao";

  if (promocaoAtiva && status !== "vencido") status = "promocao";

  return { diasRestantes, status };
}

export const STATUS_LABEL = {
  normal: "Normal",
  atencao: "Atenção",
  vencido: "Vencido",
  promocao: "Em promoção",
  "sem-validade": "Sem validade",
};

// Ícone redundante à cor, para quem não decodifica bem cor sozinha
// (a página da gerente, principalmente).
export const STATUS_ICONE = {
  normal: "🟢",
  atencao: "🟡",
  vencido: "🔴",
  promocao: "🟣",
  "sem-validade": "⚪",
};

const STATUS_COR = {
  normal: "#3e7a5b",
  atencao: "#c2790a",
  vencido: "#a83232",
  promocao: "#5a3d7a",
  "sem-validade": "#52707d",
};

export function formatarData(dataStr) {
  if (!dataStr) return "sem validade cadastrada";
  const [ano, mes, dia] = dataStr.split("-");
  return `${dia}/${mes}/${ano}`;
}

export function formatarDiasRestantes(dias) {
  if (dias === null || dias === undefined) return "Sem validade cadastrada";
  if (dias < 0) return `Venceu há ${Math.abs(dias)} dia${Math.abs(dias) === 1 ? "" : "s"}`;
  if (dias === 0) return "Vence hoje";
  if (dias === 1) return "Vence amanhã";
  return `Vence em ${dias} dias`;
}

export function formatarMoeda(valor) {
  return `R$ ${(Number(valor) || 0).toFixed(2)}`;
}

/**
 * Mostra o valor calculado normalmente, ou um aviso explícito quando o custo
 * não foi cadastrado — em vez de deixar um "R$ 0,00" passar como se fosse um
 * valor real.
 */
export function formatarValorOuAviso(quantidade, precoCusto) {
  const custo = Number(precoCusto) || 0;
  if (custo === 0 && Number(quantidade) > 0) return "Custo não cadastrado";
  return formatarMoeda((Number(quantidade) || 0) * custo);
}

/** Selo de status: ícone + texto, nunca só cor (reforço de acessibilidade). */
export function seloHtml(status) {
  return `<span class="selo selo--${status}">${STATUS_ICONE[status]} ${STATUS_LABEL[status]}</span>`;
}

/**
 * Sugestão de ação em linguagem natural — pensada para quem não tem contexto
 * do sistema (a página da gerente): transforma o dado cru em instrução.
 */
export function sugestaoAcao(status, diasRestantes) {
  if (status === "vencido") return "Já venceu — retirar da prateleira/geladeira.";
  if (status === "promocao") return `Em promoção — ${formatarDiasRestantes(diasRestantes).toLowerCase()}.`;
  if (status === "atencao") return `${formatarDiasRestantes(diasRestantes)} — considere colocar em promoção.`;
  return "";
}

/**
 * Gráfico de barras horizontais — uma barra por lote, com o nome do produto
 * escrito do lado (não escondido em tooltip) e comprimento = quantidade.
 * Troca a ideia anterior (agrupar por faixa de dias, em R$) porque agrupar
 * apagava a identidade do produto — a pergunta mais importante ("qual
 * produto vai vencer") ficava sem resposta olhando só o gráfico. E usa
 * quantidade, não valor, porque quantidade não depende de custo cadastrado.
 *
 * @param {number} limite - máximo de barras exibidas (os mais urgentes primeiro)
 * @param {Function|null} aoClicar - opcional: recebe o lote da barra clicada
 *   (o dashboard usa para abrir o lote na Vistoria; a página da gerente não passa nada)
 */
export function montarGraficoPorProduto(canvas, lotes, limite = 20, aoClicar = null) {
  const ordenados = [...lotes]
    .sort((a, b) => (a.diasRestantes ?? 99999) - (b.diasRestantes ?? 99999))
    .slice(0, limite);

  const labels = ordenados.map((l) => `${l.produtoNome} (${l.local || "—"})`);
  const valores = ordenados.map((l) => Number(l.quantidade) || 0);
  const cores = ordenados.map((l) => STATUS_COR[l.status] || STATUS_COR.normal);
  const detalhes = ordenados.map((l) => ({
    produtoNome: l.produtoNome,
    diasRestantes: l.diasRestantes,
  }));

  // Altura pensada para cada barra ter espaço legível, sem depender de
  // hover — o rótulo já mostra o produto direto no eixo.
  canvas.parentElement.style.height = `${Math.max(200, ordenados.length * 34)}px`;
  canvas.style.height = "100%";

  const chart = new Chart(canvas, {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Quantidade",
          data: valores,
          backgroundColor: cores,
          borderRadius: 4,
        },
      ],
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      onClick: (evento, elementos) => {
        if (!aoClicar || elementos.length === 0) return;
        aoClicar(ordenados[elementos[0].index]);
      },
      onHover: (evento, elementos) => {
        if (!aoClicar) return;
        evento.native.target.style.cursor = elementos.length > 0 ? "pointer" : "default";
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.parsed.x} unidade${ctx.parsed.x === 1 ? "" : "s"}`,
            afterLabel: (ctx) => formatarDiasRestantes(detalhes[ctx.dataIndex].diasRestantes),
          },
        },
      },
      scales: {
        x: { beginAtZero: true, ticks: { precision: 0 } },
      },
    },
  });

  return { chart, total: ordenados.length };
}

/**
 * Resumo de uma frase + status geral, para o cartão de destaque da página da
 * gerente — leitura de 5 segundos, sem precisar interpretar tabela/gráfico.
 */
export function calcularResumoGerente(lotes) {
  const vencidos = lotes.filter((l) => l.status === "vencido").length;
  const vencendo = lotes.filter((l) => l.status === "atencao").length;
  const emPromocao = lotes.filter((l) => l.status === "promocao").length;

  if (vencidos > 0) {
    return {
      status: "vencido",
      numero: vencidos,
      texto: vencidos === 1 ? "produto vencido" : "produtos vencidos",
    };
  }
  // "Em atenção" depende da antecedência de alerta de cada produto, então o
  // texto não promete prazo ("esta semana"); promoção ligada é contada à parte.
  if (vencendo > 0) {
    return {
      status: "atencao",
      numero: vencendo,
      texto: vencendo === 1 ? "produto vencendo em breve" : "produtos vencendo em breve",
    };
  }
  if (emPromocao > 0) {
    return {
      status: "atencao",
      numero: emPromocao,
      texto: emPromocao === 1 ? "produto em promoção" : "produtos em promoção",
    };
  }
  return { status: "ok", numero: null, texto: "Tudo em dia" };
}

/**
 * Quanto cada produto representa do estoque total, em quantidade — não em
 * valor, porque a pergunta ("tenho 15% de Sprite") é sobre volume físico
 * pra decidir o que pedir, não sobre dinheiro. O total é sempre a soma de
 * TODOS os lotes recebidos (independente do filtro de local aplicado na
 * tela), porque "15% de tudo que eu tenho" não muda conforme você filtra.
 */
export function calcularPercentuaisEstoque(lotes) {
  const porProduto = {};
  let totalGeral = 0;

  lotes.forEach((l) => {
    const qtd = Number(l.quantidade) || 0;
    totalGeral += qtd;
    const chave = l.produtoNome;
    if (!porProduto[chave]) {
      porProduto[chave] = { produtoNome: chave, quantidade: 0, local: {} };
    }
    porProduto[chave].quantidade += qtd;
    porProduto[chave].local[l.local || "—"] = (porProduto[chave].local[l.local || "—"] || 0) + qtd;
  });

  return Object.values(porProduto)
    .map((p) => ({
      ...p,
      percentual: totalGeral > 0 ? (p.quantidade / totalGeral) * 100 : 0,
    }))
    .sort((a, b) => b.quantidade - a.quantidade);
}


/**
 * Escapa texto antes de inseri-lo em HTML.
 * Evita que nomes ou campos vindos do Firestore sejam interpretados como marcação.
 */
export function escapeHtml(valor) {
  return String(valor ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
