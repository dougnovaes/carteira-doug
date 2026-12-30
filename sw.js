// Guarda o aplicativo para abrir mais rápido e sem rede; os dados (data/*.enc) vêm sempre da rede quando há conexão.
const CACHE = 'carteira-v14';
const APP = ['./', 'index.html', 'css/celular.css', 'js/celular.js', 'js/engine.js', 'js/navegador.js', 'js/cripto.js', 'lib/echarts.min.js', 'manifest.webmanifest', 'icons/icon192.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(APP)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  const dados = u.pathname.includes('/data/');
  // cache 'no-cache': sempre pergunta ao site se o arquivo mudou (o GitHub Pages deixaria o navegador reaproveitar a
  // cópia por até 10 minutos, e um app recém-atualizado abriria na versão antiga)
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => { if (r.ok && !dados) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); } if (r.ok && dados) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(u.pathname, cp)); } return r; })
    .catch(() => caches.match(dados ? u.pathname : e.request)));
});
