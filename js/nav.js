import { sair } from "./auth-guard.js";

const ICONES = {
  inicio: '<path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9"/><path d="M9 20v-6h6v6"/>',
  bebidas: '<path d="M7 3h10l-1 18H8L7 3Z"/><path d="M8 7h8"/><path d="M9 3V1h6v2"/>',
  validades: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  ofertas: '<path d="M20.5 13.5 13 21l-10-10V3h8l9.5 9.5a.7.7 0 0 1 0 1Z"/><circle cx="7.5" cy="7.5" r="1"/>',
  vistoria: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v3H9z"/><path d="m9 13 2 2 4-4"/>',
  produtos: '<path d="M4 5.5 12 2l8 3.5v13L12 22l-8-3.5v-13Z"/><path d="m4.5 5.8 7.5 3.4 7.5-3.4M12 9.2V22"/>',
  estoque: '<path d="m3 7 9-4 9 4-9 4-9-4Z"/><path d="M3 7v10l9 4 9-4V7M12 11v10"/>',
  movimentacoes: '<path d="M4 7h15l-3-3"/><path d="M20 17H5l3 3"/><path d="M4 7v4m16 6v-4"/>',
  graficos: '<path d="M4 19V5M4 19h17"/><path d="m7 15 4-4 3 2 5-6"/>',
  previsao: '<path d="M3 17 9 11l4 3 8-9"/><path d="M15 5h6v6"/>',
  cozinha: '<path d="M4 10h16l-1 11H5L4 10Z"/><path d="M8 10V6a4 4 0 0 1 8 0v4"/>',
  promocoes: '<path d="M20.5 13.5 13 21l-10-10V3h8l9.5 9.5a.7.7 0 0 1 0 1Z"/><circle cx="7.5" cy="7.5" r="1"/>',
  pedidos: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/><path d="m9 15 2 2 4-4"/>',
  perdas: '<path d="M3 7h18"/><path d="M8 7V4h8v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v5M14 11v5"/>',
  configuracoes: '<circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.5.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.5-.9l-1.7.6-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.8l-1.4-1.1 1.4-2.4 1.7.6a8 8 0 0 1 1.5-.9l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.5.9l1.7-.6 1.4 2.4-1.4 1.1a7 7 0 0 1 0 1.8Z"/>',
  mais: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  sair: '<path d="M10 17l5-5-5-5"/><path d="M15 12H3"/><path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7"/>'
};

const PRINCIPAIS = [
  ["index.html", "dashboard", "Início", "inicio"],
  ["estoque.html", "estoque", "Estoque", "estoque"],
  ["bebidas.html", "bebidas", "Bebidas", "bebidas"],
  ["validade-doces.html", "validade-doces", "Validades", "validades"],
  ["ofertas-padaria.html", "ofertas-padaria", "Ofertas da padaria", "ofertas"]
];

// Movimentações e Previsão ficam fora do menu: dependiam das vendas
// registradas pelo Caixa, que foi removido. As páginas continuam
// existindo (acessíveis pelo endereço).
const SECUNDARIOS = [
  ["pedidos.html", "pedidos", "Pedidos", "pedidos"],
  ["vistoria.html", "vistoria", "Vistoria", "vistoria"],
  ["promocoes.html", "promocoes", "Promoções", "promocoes"],
  ["perdas.html", "perdas", "Perdas", "perdas"],
  ["produtos.html", "produtos", "Produtos", "produtos"],
  ["graficos.html", "graficos", "Gráficos", "graficos"],
  ["estoque-cozinha.html", "estoque-cozinha", "Estoque da cozinha", "cozinha"],
  ["cozinha.html", "cozinha", "Contagem da cozinha", "cozinha"],
  ["configuracoes.html", "configuracoes", "Configurações", "configuracoes"]
];

// ---------- Abas ativas/desativadas ----------
// As abas desativadas somem do menu. A lista fica salva no estabelecimento
// (vale para todos os aparelhos) e uma cópia neste aparelho evita "piscar" ao abrir.
const CHAVE_ABAS = "fdl-abas-ocultas";
const FIXAS = ["dashboard", "configuracoes"]; // Início e Configurações nunca somem

export const ABAS = [...PRINCIPAIS, ...SECUNDARIOS]
  .filter(([, id]) => !FIXAS.includes(id))
  .map(([href, id, rotulo]) => ({ id, rotulo, href }));

export function abasOcultas() {
  try {
    const lista = JSON.parse(localStorage.getItem(CHAVE_ABAS) || "[]");
    return Array.isArray(lista) ? lista.filter((x) => typeof x === "string") : [];
  } catch { return []; }
}

export function guardarAbasOcultas(lista) {
  try { localStorage.setItem(CHAVE_ABAS, JSON.stringify(lista)); } catch { /* sem armazenamento */ }
  window.dispatchEvent(new Event("fdl:abas"));
}

function icone(nome) {
  return '<svg class="nav-icone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONES[nome] + '</svg>';
}

function criarLink([href, pagina, rotulo, simbolo], classe) {
  const a = document.createElement("a");
  a.href = href;
  a.className = classe;
  a.dataset.pagina = pagina;
  a.innerHTML = icone(simbolo) + '<span class="nav-rotulo"></span>';
  a.querySelector(".nav-rotulo").textContent = rotulo;
  return a;
}

let ouvinteDocumento = null;

// Logo da Padaria da Cris no cabeçalho (celular) e no topo do menu lateral (computador).
function inserirMarca(barra) {
  const topo = document.querySelector(".topo");
  if (topo && !topo.querySelector(".marca-logo")) {
    const img = document.createElement("img");
    img.className = "marca-logo";
    img.src = "img/logo-padaria.png";
    img.alt = "Padaria da Cris";
    img.width = 44; img.height = 44;
    const texto = document.createElement("div");
    texto.className = "topo-texto";
    texto.append(...topo.childNodes);
    topo.append(img, texto);
  }
  if (barra && !barra.querySelector(".nav-marca")) {
    const a = document.createElement("a");
    a.className = "nav-marca";
    a.href = "index.html";
    a.innerHTML = '<img class="marca-logo" src="img/logo-padaria.png" alt="Padaria da Cris" width="56" height="56"><span><strong>Padaria da Cris</strong><small>GESTÃO FDL</small></span>';
    barra.prepend(a);
  }
}

export function iniciarNavegacao() {
  const ocultas = new Set(abasOcultas());
  const visivel = ([, id]) => FIXAS.includes(id) || !ocultas.has(id);
  const paginaAtual = document.body.dataset.paginaAtual || "";
  const barra = document.querySelector(".tabbar");
  const menu = document.getElementById("menu-mais");
  if (!barra || !menu) return;

  const links = PRINCIPAIS.filter(visivel).map(item => criarLink(item, "tabbar-item"));
  const mais = document.createElement("button");
  mais.type = "button";
  mais.className = "tabbar-item";
  mais.id = "btn-mais";
  mais.setAttribute("aria-haspopup", "true");
  mais.setAttribute("aria-expanded", "false");
  mais.innerHTML = icone("mais") + '<span class="nav-rotulo">Mais</span>';
  barra.replaceChildren(...links, mais);
  inserirMarca(barra);

  const itens = SECUNDARIOS.filter(visivel).map(item => criarLink(item, "menu-mais-item"));
  const sairLink = document.createElement("a");
  sairLink.href = "#";
  sairLink.id = "link-sair";
  sairLink.className = "menu-mais-item menu-mais-sair";
  sairLink.innerHTML = icone("sair") + '<span class="nav-rotulo">Sair</span>';
  menu.replaceChildren(...itens, sairLink);
  // O CSS do menu lateral (telas grandes) espera o submenu dentro da barra de navegação;
  // no celular ele continua abrindo pelo botão "Mais".
  barra.appendChild(menu);

  document.querySelectorAll("[data-pagina]").forEach(el => {
    if (el.dataset.pagina === paginaAtual) {
      el.classList.add("ativo");
      if (el.tagName === "A") el.setAttribute("aria-current", "page");
    }
  });

  mais.addEventListener("click", evento => {
    evento.stopPropagation();
    menu.hidden = !menu.hidden;
    mais.setAttribute("aria-expanded", String(!menu.hidden));
  });
  if (ouvinteDocumento) document.removeEventListener("click", ouvinteDocumento);
  ouvinteDocumento = evento => {
    if (!menu.hidden && !menu.contains(evento.target) && !mais.contains(evento.target)) {
      menu.hidden = true;
      mais.setAttribute("aria-expanded", "false");
    }
  };
  document.addEventListener("click", ouvinteDocumento);
  sairLink.addEventListener("click", evento => {
    evento.preventDefault();
    sair().catch(erro => console.error("Falha ao sair:", erro));
  });
}

window.addEventListener("fdl:abas", () => iniciarNavegacao());
iniciarNavegacao();
