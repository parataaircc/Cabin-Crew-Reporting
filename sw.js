// Cabin Report service worker — 앱 화면은 오프라인에서도 열리게 캐시, 데이터 요청은 항상 네트워크
const CACHE = 'ccr-crew-v86';
const ASSETS = ['./', 'index.html', 'style.css', 'common.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'logo-navy.png', 'symbol-white.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.indexOf('/admin/') >= 0) return;   // 관리자 화면은 서비스워커를 거치지 않음 (홈 화면 앱에서도 빠르게)
  // 네트워크 우선 → 실패하면 캐시 (배포 후 새 버전이 바로 반영되도록)
  e.respondWith(
    // 브라우저 HTTP 캐시(GitHub Pages 최대 10분)를 건너뛰고 항상 서버에 새 버전 확인
    fetch(e.request, { cache: 'no-cache' }).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
