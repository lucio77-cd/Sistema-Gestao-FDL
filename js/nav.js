import { sair } from "./auth-guard.js";

const ICONES = {
  inicio: '<path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9"/><path d="M9 20v-6h6v6"/>',
  bebidas: '<path d="M7 3h10l-1 18H8L7 3Z"/><path d="M8 7h8"/><path d="M9 3V1h6v2"/>',
  validades: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  ofertas: '<path d="M20.5 13.5 13 21l-10-10V3h8l9.5 9.5a.7.7 0 0 1 0 1Z"/><circle cx="7.5" cy="7.5" r="1"/>',
  produtos: '<path d="M4 5.5 12 2l8 3.5v13L12 22l-8-3.5v-13Z"/><path d="m4.5 5.8 7.5 3.4 7.5-3.4M12 9.2V22M8 3.8l8 3.5"/>',
  configuracoes: '<path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.5.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.5-.9l-1.7.6-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.8l-1.4-1.1 1.4-2.4 1.7.6a8 8 0 0 1 1.5-.9l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.5.9l1.7-.6 1.4 2.4-1.4 1.1a7 7 0 0 1 0 1.8Z"/>',
  mais: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  sair: '<path d="M10 17l5-5-5-5"/><path d="M15 12H3"/><path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7"/>'
};

function icone(nome) {
  return '<svg class="nav-icone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONES[nome] + '</svg>';
}

function linkNav(href, pagina, rotulo, simbolo) {
  const a = document.createElement("a");
  a.href = href;
  a.className = "tabbar-item";
  a.dataset.pagina = pagina;
  a.innerHTML = icone(simbolo) + '<span class="nav-rotulo">' + rotulo + '</span>';
  return a;
}

export function iniciarNavegacao() {
  const paginaAtual = document.body.dataset.paginaAtual || "";
  const barra = document.querySelector(".tabbar");
  const menu = document.getElementById("menu-mais");
  if (!barra || !menu) return;

  // Uma única estrutura visual em todas as páginas: mesmos ícones,
  // rótulos e ordem. A página atual só altera o estado ativo.
  const inicio = linkNav("index.html", "dashboard", "Início", "inicio");
  const bebidas = linkNav("bebidas.html", "bebidas", "Bebidas", "bebidas");
  const validades = linkNav("validade-doces.html", "validade-doces", "Validades", "validades");
  const mais = document.createElement("button");
  mais.type = "button";
  mais.className = "tabbar-item";
  mais.id = "btn-mais";
  mais.setAttribute("aria-haspopup", "true");
  mais.setAttribute("aria-expanded", "false");
  mais.innerHTML = icone("mais") + '<span class="nav-rotulo">Mais</span>';
  barra.replaceChildren(inicio, bebidas, validades, mais);

  const ofertas = linkNav("ofertas-padaria.html", "ofertas-padaria", "Ofertas da padaria", "ofertas");
  const produtos = linkNav("produtos.html", "produtos", "Produtos", "produtos");
  const configuracoes = linkNav("configuracoes.html", "configuracoes", "Configurações", "configuracoes");
  ofertas.className = "menu-mais-item";
  produtos.className = "menu-mais-item";
  configuracoes.className = "menu-mais-item";

  const sairLink = document.createElement("a");
  sairLink.href = "#";
  sairLink.id = "link-sair";
  sairLink.className = "menu-mais-item menu-mais-sair";
  sairLink.innerHTML = icone("sair") + '<span class="nav-rotulo">Sair</span>';
  menu.replaceChildren(ofertas, produtos, configuracoes, sairLink);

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
  document.addEventListener("click", evento => {
    if (!menu.hidden && !menu.contains(evento.target) && !mais.contains(evento.target)) {
      menu.hidden = true;
      mais.setAttribute("aria-expanded", "false");
    }
  });
  sairLink.addEventListener("click", evento => {
    evento.preventDefault();
    sair().catch(erro => console.error("Falha ao sair:", erro));
  });
}
