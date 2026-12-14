// 자동 생성 파일 — tools/sw.template.js 를 고치고 node tools/build.mjs 실행
const CACHE = 'escape-a1799fbb110c';
const FILES = [
 "./",
 "app.js",
 "config.js",
 "icon.svg",
 "img/A.jpg",
 "img/B.jpg",
 "img/C.jpg",
 "img/D.jpg",
 "img/E.jpg",
 "img/F.jpg",
 "img/G.jpg",
 "img/G_final.jpg",
 "img/H.jpg",
 "index.html",
 "manifest.webmanifest",
 "style.css"
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('escape-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'version') e.source.postMessage({ type: 'version', version: CACHE });
});

// 같은 출처 GET 만 캐시에서 응답 (기록 전송 POST 는 건드리지 않음)
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).catch(() => caches.match('./')))
  );
});
