import { sair } from "./auth-guard.js";

export function iniciarNavegacao() {
  const paginaAtual = document.body.dataset.paginaAtual || "";
  const barra = document.querySelector(".tabbar");
  const menu = document.getElementById("menu-mais");
  const botaoMais = document.getElementById("btn-mais");

  if (barra) {
    barra.querySelectorAll('a[href="vistoria.html"], a[href="promocoes.html"]').forEach(el => el.remove());
    if (!barra.querySelector('a[href="bebidas.html"]')) {
      const bebidas = document.createElement("a");
      bebidas.href = "bebidas.html";
      bebidas.className = "tabbar-item";
      bebidas.dataset.pagina = "bebidas";
      bebidas.innerHTML = '<span aria-hidden="true">◷</span><span>Bebidas</span>';
      const inicio = barra.querySelector('a[href="index.html"]');
      if (inicio) inicio.insertAdjacentElement("afterend", bebidas);
      else barra.prepend(bebidas);
    }
    const linkValidades = barra.querySelector('a[href="validade-doces.html"]') ||
      (() => {
        const a = document.createElement("a");
        a.href = "validade-doces.html";
        a.className = "tabbar-item";
        a.dataset.pagina = "validade-doces";
        a.innerHTML = '<span aria-hidden="true">◷</span><span>Validades</span>';
        const bebidas = barra.querySelector('a[href="bebidas.html"]');
        if (bebidas) bebidas.insertAdjacentElement("afterend", a);
        else barra.prepend(a);
        return a;
      })();
    linkValidades.querySelector("span:last-child").textContent = "Validades";
    linkValidades.dataset.pagina = "validade-doces";
  }

  if (menu) {
    menu.querySelectorAll("a").forEach(a => {
      const href = a.getAttribute("href") || "";
      if (!["configuracoes.html", "#", "ofertas-padaria.html", "produtos.html"].includes(href)) a.remove();
    });
    if (!menu.querySelector('a[href="ofertas-padaria.html"]')) {
      const a = document.createElement("a");
      a.href = "ofertas-padaria.html";
      a.dataset.pagina = "ofertas-padaria";
      a.textContent = "Ofertas da padaria";
      menu.prepend(a);
    }
    if (!menu.querySelector('a[href="produtos.html"]')) {
      const a = document.createElement("a");
      a.href = "produtos.html";
      a.dataset.pagina = "produtos";
      a.textContent = "Produtos";
      menu.insertBefore(a, menu.querySelector("#link-sair"));
    }
  }

  document.querySelectorAll("[data-pagina]").forEach(el => {
    if (el.dataset.pagina === paginaAtual) {
      el.classList.add("ativo");
      if (el.tagName === "A") el.setAttribute("aria-current", "page");
    }
  });
  if (botaoMais && menu) {
    botaoMais.addEventListener("click", e => {
      e.stopPropagation();
      menu.hidden = !menu.hidden;
      botaoMais.setAttribute("aria-expanded", String(!menu.hidden));
    });
    document.addEventListener("click", e => {
      if (!menu.hidden && !menu.contains(e.target) && !botaoMais.contains(e.target)) {
        menu.hidden = true;
        botaoMais.setAttribute("aria-expanded", "false");
      }
    });
  }
  const linkSair = document.getElementById("link-sair");
  linkSair?.addEventListener("click", e => {
    e.preventDefault();
    sair().catch(erro => console.error("Falha ao sair:", erro));
  });
}
