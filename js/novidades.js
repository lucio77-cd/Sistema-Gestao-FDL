// Aviso de novidades apresentado pelo Validinho, o pãozinho que cuida da validade.
//
// Regras:
// - Aparece só nas 3 primeiras ENTRADAS em cada aparelho (localStorage).
//   Uma entrada é a primeira tela aberta depois que o navegador/aba começa
//   uma sessão nova (sessionStorage); navegar entre páginas não conta de novo.
// - Para mostrar de novo no futuro com novidades diferentes, basta mudar
//   NOVIDADES_VERSAO e a lista NOVIDADES.
//
// Escolhas de comportamento (por que é assim):
// - Personagem com traços de "carinha de bebê" (cabeça grande, olhos grandes,
//   bochechas) gera simpatia e confiança imediata.
// - Texto curto, no máximo 4 itens, cada um com um benefício claro: é fácil de
//   escanear e não cansa.
// - Cada uma das 3 aparições tem uma fala diferente (apresentação, lembrete,
//   despedida) para não virar ruído repetido; a última avisa que é a última,
//   o que fecha o assunto com leveza.
// - O usuário manda: dá para fechar com Fechar, X, Esc ou clicando fora, e o
//   botão principal é um convite, não uma obrigação.
// - Animações suaves e desligadas para quem prefere menos movimento.

const NOVIDADES_VERSAO = "2026-12-18";
const MAXIMO_APARICOES = 3;
const CHAVE_CONTADOR = "fdl-novidades-" + NOVIDADES_VERSAO;
const CHAVE_SESSAO = "fdl-novidades-sessao";

const NOVIDADES = [
  { icone: "🥤", titulo: "Bebida nova, sem catálogo", texto: 'Em Bebidas, use "+ Novo produto" e já registre o lote.' },
  { icone: "🔎", titulo: "Busca por nome", texto: "Procure em Bebidas, Prateleira e Perdas." },
  { icone: "🧹", titulo: "Excluir e sem repetição", texto: "Apague lançamento errado. Lote repetido é barrado." },
  { icone: "📈", titulo: "Gráficos de vencimento", texto: "Veja o que vence, o que vira perda e o que sobra." }
];

const FALAS = [
  { titulo: "Oi! Eu sou o Validinho!", texto: "Cuido das validades por aqui e trouxe novidades para deixar seu dia mais fácil:" },
  { titulo: "Voltei! Olha só que legal", texto: "Já deu uma espiada? Leva só 10 segundos:" },
  { titulo: "Última vez que apareço!", texto: "Prometo não incomodar mais. Antes de ir, só lembrando as novidades:" }
];

function lerContador() {
  try {
    const valor = Number(localStorage.getItem(CHAVE_CONTADOR));
    return Number.isInteger(valor) && valor >= 0 ? valor : 0;
  } catch (_) {
    return null; // sem armazenamento: não mostra, para nunca repetir sem limite
  }
}

function gravarContador(valor) {
  try { localStorage.setItem(CHAVE_CONTADOR, String(valor)); return true; } catch (_) { return false; }
}

function ehNovaEntrada() {
  try {
    if (sessionStorage.getItem(CHAVE_SESSAO)) return false;
    sessionStorage.setItem(CHAVE_SESSAO, "1");
    return true;
  } catch (_) {
    return false;
  }
}

const MASCOTE_SVG = `
<svg class="validinho-svg" viewBox="0 0 120 120" width="104" height="104" role="img" aria-label="Validinho, um pãozinho sorridente">
  <ellipse cx="60" cy="111" rx="30" ry="5" fill="#000" opacity=".12"/>
  <g class="validinho-corpo">
    <ellipse cx="17" cy="78" rx="8" ry="6" fill="#E9A445" transform="rotate(-20 17 78)"/>
    <g class="validinho-braco"><ellipse cx="103" cy="74" rx="8" ry="6" fill="#E9A445" transform="rotate(25 103 74)"/></g>
    <path d="M60 24c26 0 45 17 45 42 0 24-17 41-45 41S15 90 15 66c0-25 19-42 45-42Z" fill="#F2B45A"/>
    <path d="M60 24c-16 0-30 7-37 19 9-6 21-9 37-9s28 3 37 9c-7-12-21-19-37-19Z" fill="#F8CF85"/>
    <path d="M42 36c3 4 3 8 0 12M60 33c3 4 3 9 0 13M78 36c3 4 3 8 0 12" fill="none" stroke="#D08A2E" stroke-width="3" stroke-linecap="round"/>
    <g class="validinho-olhos">
      <ellipse cx="45" cy="70" rx="7.5" ry="8.5" fill="#3B2412"/>
      <ellipse cx="75" cy="70" rx="7.5" ry="8.5" fill="#3B2412"/>
      <circle cx="47.8" cy="66.6" r="2.8" fill="#fff"/>
      <circle cx="77.8" cy="66.6" r="2.8" fill="#fff"/>
      <circle cx="43" cy="73" r="1.3" fill="#fff"/>
      <circle cx="73" cy="73" r="1.3" fill="#fff"/>
    </g>
    <ellipse cx="32" cy="82" rx="8" ry="5" fill="#F08A7E" opacity=".65"/>
    <ellipse cx="88" cy="82" rx="8" ry="5" fill="#F08A7E" opacity=".65"/>
    <path d="M53 83q7 8 14 0" fill="none" stroke="#3B2412" stroke-width="3" stroke-linecap="round"/>
    <circle cx="94" cy="34" r="12" fill="#fff" stroke="#235571" stroke-width="3"/>
    <path d="M94 27v7l5 3" fill="none" stroke="#235571" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>`;

const ESTILO = `
.novidades-fundo{position:fixed;inset:0;z-index:2000;display:flex;align-items:flex-end;justify-content:center;background:rgba(10,20,26,.5);padding:0;animation:novidades-fade .25s ease-out}
.novidades-cartao{position:relative;width:100%;max-width:460px;max-height:92vh;overflow:auto;background:var(--surface,#fff);color:var(--ink,#16232b);border-radius:22px 22px 0 0;padding:1rem 1.1rem calc(1.1rem + env(safe-area-inset-bottom,0px));box-shadow:0 -10px 40px rgba(0,0,0,.25);animation:novidades-sobe .38s cubic-bezier(.2,.9,.3,1.1)}
@media (min-width:600px){.novidades-fundo{align-items:center;padding:1rem}.novidades-cartao{border-radius:22px}}
.novidades-fechar{position:absolute;top:.5rem;right:.5rem;width:44px;height:44px;border:0;border-radius:50%;background:transparent;color:inherit;font-size:1.5rem;line-height:1;cursor:pointer;opacity:.7}
.novidades-fechar:hover,.novidades-fechar:focus-visible{opacity:1;background:rgba(128,128,128,.18)}
.novidades-topo{display:flex;align-items:flex-end;gap:.4rem;padding-right:2.2rem}
.validinho-svg{flex:none;display:block;overflow:visible}
.validinho-corpo{animation:validinho-pulo 2.6s ease-in-out infinite;transform-origin:60px 107px}
.validinho-olhos{animation:validinho-piscar 4.5s infinite;transform-origin:60px 70px}
.validinho-braco{animation:validinho-tchau 1.6s ease-in-out infinite;transform-origin:96px 76px}
.novidades-balao{position:relative;flex:1;background:rgba(242,180,90,.2);border:2px solid rgba(208,138,46,.45);border-radius:16px;padding:.7rem .85rem;margin-bottom:1.1rem}
.novidades-balao::before{content:"";position:absolute;left:-9px;bottom:16px;width:14px;height:14px;background:inherit;border-left:2px solid rgba(208,138,46,.45);border-bottom:2px solid rgba(208,138,46,.45);transform:rotate(45deg);border-radius:0 0 0 4px}
.novidades-balao h2{margin:0 0 .2rem;font-size:1.05rem;line-height:1.25}
.novidades-balao p{margin:0;font-size:.9rem;line-height:1.4}
.novidades-lista{list-style:none;margin:.2rem 0 .9rem;padding:0;display:grid;gap:.5rem}
.novidades-lista li{display:flex;gap:.7rem;align-items:flex-start;padding:.6rem .7rem;border-radius:14px;background:rgba(128,128,128,.1)}
.novidades-icone{flex:none;font-size:1.4rem;line-height:1.2}
.novidades-lista strong{display:block;font-size:.95rem}
.novidades-lista span.novidades-texto{display:block;font-size:.85rem;opacity:.85;margin-top:.1rem}
.novidades-acoes{display:grid;gap:.5rem}
.novidades-acoes .btn{width:100%;min-height:46px;text-align:center;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
.novidades-pontos{display:flex;justify-content:center;align-items:center;gap:.4rem;margin-top:.8rem;font-size:.78rem;opacity:.75}
.novidades-pontos i{width:8px;height:8px;border-radius:50%;background:rgba(128,128,128,.45)}
.novidades-pontos i.ativo{background:#E9A445}
@keyframes novidades-fade{from{opacity:0}to{opacity:1}}
@keyframes novidades-sobe{from{transform:translateY(40px);opacity:0}to{transform:none;opacity:1}}
@keyframes validinho-pulo{0%,100%{transform:translateY(0) scale(1,1)}50%{transform:translateY(-4px) scale(1.01,.99)}}
@keyframes validinho-piscar{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.1)}}
@keyframes validinho-tchau{0%,100%{transform:rotate(0)}50%{transform:rotate(-22deg)}}
@media (prefers-reduced-motion:reduce){.novidades-fundo,.novidades-cartao,.validinho-corpo,.validinho-olhos,.validinho-braco{animation:none}}
`;

export function mostrarNovidades() {
  if (document.getElementById("novidades-fundo")) return;
  const vistas = lerContador();
  if (vistas === null || vistas >= MAXIMO_APARICOES) return;
  if (!ehNovaEntrada()) return;

  const numero = vistas + 1;
  if (!gravarContador(numero)) return;

  const fala = FALAS[Math.min(numero, FALAS.length) - 1];
  const naPaginaDeGraficos = document.body?.dataset?.paginaAtual === "graficos";

  if (!document.getElementById("novidades-estilo")) {
    const estilo = document.createElement("style");
    estilo.id = "novidades-estilo";
    estilo.textContent = ESTILO;
    document.head.appendChild(estilo);
  }

  const fundo = document.createElement("div");
  fundo.id = "novidades-fundo";
  fundo.className = "novidades-fundo";
  fundo.innerHTML = `
    <section class="novidades-cartao" role="dialog" aria-modal="true" aria-labelledby="novidades-titulo">
      <button type="button" class="novidades-fechar" aria-label="Fechar novidades">×</button>
      <div class="novidades-topo">
        ${MASCOTE_SVG}
        <div class="novidades-balao">
          <h2 id="novidades-titulo"></h2>
          <p></p>
        </div>
      </div>
      <ul class="novidades-lista"></ul>
      <div class="novidades-acoes">
        ${naPaginaDeGraficos ? "" : '<a class="btn" id="novidades-ver" href="graficos.html">Ver os gráficos novos</a>'}
        <button type="button" class="btn btn-secundario" id="novidades-fechar-2">${naPaginaDeGraficos ? "Entendi, obrigado!" : "Agora não"}</button>
      </div>
      <div class="novidades-pontos" aria-label="Aparição ${numero} de ${MAXIMO_APARICOES}">
        ${Array.from({ length: MAXIMO_APARICOES }, (_, i) => `<i class="${i < numero ? "ativo" : ""}"></i>`).join("")}
        <span>${numero} de ${MAXIMO_APARICOES}</span>
      </div>
    </section>`;

  fundo.querySelector("#novidades-titulo").textContent = fala.titulo;
  fundo.querySelector(".novidades-balao p").textContent = fala.texto;
  const lista = fundo.querySelector(".novidades-lista");
  NOVIDADES.forEach(item => {
    const li = document.createElement("li");
    const icone = document.createElement("span");
    icone.className = "novidades-icone";
    icone.setAttribute("aria-hidden", "true");
    icone.textContent = item.icone;
    const corpo = document.createElement("div");
    const titulo = document.createElement("strong");
    titulo.textContent = item.titulo;
    const texto = document.createElement("span");
    texto.className = "novidades-texto";
    texto.textContent = item.texto;
    corpo.append(titulo, texto);
    li.append(icone, corpo);
    lista.appendChild(li);
  });

  const anterior = document.activeElement;
  function fechar() {
    document.removeEventListener("keydown", aoTeclar);
    fundo.remove();
    if (anterior && typeof anterior.focus === "function") anterior.focus({ preventScroll: true });
  }
  function aoTeclar(evento) {
    if (evento.key === "Escape") { fechar(); return; }
    if (evento.key !== "Tab") return;
    const focaveis = [...fundo.querySelectorAll("button, a[href]")];
    if (!focaveis.length) return;
    const primeiro = focaveis[0], ultimo = focaveis[focaveis.length - 1];
    if (evento.shiftKey && document.activeElement === primeiro) { evento.preventDefault(); ultimo.focus(); }
    else if (!evento.shiftKey && document.activeElement === ultimo) { evento.preventDefault(); primeiro.focus(); }
  }

  fundo.addEventListener("click", evento => { if (evento.target === fundo) fechar(); });
  fundo.querySelector(".novidades-fechar").addEventListener("click", fechar);
  fundo.querySelector("#novidades-fechar-2").addEventListener("click", fechar);
  document.addEventListener("keydown", aoTeclar);

  // Um instante depois de a tela carregar, para não competir com o conteúdo.
  setTimeout(() => {
    if (!document.body) return;
    document.body.appendChild(fundo);
    (fundo.querySelector("#novidades-ver") || fundo.querySelector("#novidades-fechar-2")).focus({ preventScroll: true });
  }, 700);
}
