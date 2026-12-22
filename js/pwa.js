// PWA: registra o service worker e mostra o botão "Instalar app".
const ESTILO = `
.pwa-instalar{position:fixed;right:14px;bottom:calc(84px + env(safe-area-inset-bottom));z-index:60;display:flex;gap:6px;align-items:center;background:#22A06B;color:#fff;border:0;border-radius:999px;padding:11px 18px;font:600 15px/1 system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.35);cursor:pointer}
.pwa-instalar:active{transform:scale(.97)}
.pwa-ios{position:fixed;left:12px;right:12px;bottom:calc(84px + env(safe-area-inset-bottom));z-index:61;background:#fff;color:#1C1718;border-radius:14px;padding:14px 16px;font:15px/1.45 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.4)}
.pwa-ios button{margin-top:8px;border:0;background:#22A06B;color:#fff;border-radius:8px;padding:8px 14px;font:600 14px system-ui,sans-serif}
`;

let promptInstalacao = null;
let botao = null;

const instalado = () =>
  window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;
const ehIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;

function injetarEstilo() {
  if (document.getElementById("pwa-estilo")) return;
  const s = document.createElement("style");
  s.id = "pwa-estilo";
  s.textContent = ESTILO;
  document.head.appendChild(s);
}

function removerBotao() {
  botao?.remove();
  botao = null;
}

function mostrarBotao() {
  if (botao || instalado()) return;
  injetarEstilo();
  botao = document.createElement("button");
  botao.type = "button";
  botao.className = "pwa-instalar";
  botao.textContent = "⬇ Instalar app";
  botao.addEventListener("click", async () => {
    if (promptInstalacao) {
      promptInstalacao.prompt();
      await promptInstalacao.userChoice.catch(() => {});
      promptInstalacao = null;
      removerBotao();
    } else if (ehIOS()) {
      mostrarAjudaIOS();
    }
  });
  document.body.appendChild(botao);
}

function mostrarAjudaIOS() {
  injetarEstilo();
  if (document.querySelector(".pwa-ios")) return;
  const caixa = document.createElement("div");
  caixa.className = "pwa-ios";
  caixa.innerHTML = 'Para instalar no iPhone/iPad: toque em <strong>Compartilhar</strong> (quadrado com seta) e depois em <strong>Adicionar à Tela de Início</strong>.<br><button type="button">Entendi</button>';
  caixa.querySelector("button").addEventListener("click", () => caixa.remove());
  document.body.appendChild(caixa);
}

window.addEventListener("beforeinstallprompt", (evento) => {
  evento.preventDefault();
  promptInstalacao = evento;
  mostrarBotao();
});

window.addEventListener("appinstalled", () => {
  promptInstalacao = null;
  removerBotao();
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((erro) => console.warn("Service worker não registrado:", erro));
  });
}

// iOS Safari não dispara beforeinstallprompt: mostra o botão com instruções.
if (ehIOS() && !instalado()) {
  window.addEventListener("load", mostrarBotao);
}
