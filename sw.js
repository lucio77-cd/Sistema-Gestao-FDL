// Service worker do Gestão FDL.
// Estratégia: o app (HTML/CSS/JS) abre rápido do cache e se atualiza em segundo plano;
// dados do Firebase/Firestore NUNCA passam por aqui (sempre vão direto à rede).
const VERSAO = "fdl-v2";
const NUCLEO = [
  "./", "index.html", "login.html", "css/styles.css", "css/theme-dark.css",
  "js/theme.js", "js/pwa.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "img/logo-padaria.png"
];

self.addEventListener("install", (evento) => {
  evento.waitUntil(
    caches.open(VERSAO).then((cache) => Promise.allSettled(NUCLEO.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(
    caches.keys()
      .then((chaves) => Promise.all(chaves.filter((c) => c !== VERSAO).map((c) => caches.delete(c))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (evento) => {
  const req = evento.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Firebase, CDNs, etc.: direto na rede

  evento.respondWith(
    caches.match(req).then((emCache) => {
      const rede = fetch(req).then((resp) => {
        if (resp && resp.ok) {
          const copia = resp.clone();
          caches.open(VERSAO).then((cache) => cache.put(req, copia));
        }
        return resp;
      }).catch(() => emCache || (req.mode === "navigate" ? caches.match("index.html") : undefined));
      return emCache || rede;
    })
  );
});
