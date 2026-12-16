// Cabin Report service worker — 앱 화면은 오프라인에서도 열리게 캐시, 데이터 요청은 항상 네트워크
const CACHE = 'ccr-crew-v211';
const DOCS_CACHE = 'we-docs';   // 문서(Cabin Crew Notice · WE: Together · 작성 안내) — 앱을 업데이트해도 지우지 않음 → 오프라인에서도 보임
const ASSETS = ['./', 'index.html', 'style.css', 'common.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'logo-navy.png', 'symbol-white.png', 'symbol-navy.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== DOCS_CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.indexOf('/admin/') >= 0) return;   // 관리자 화면은 서비스워커를 거치지 않음 (홈 화면 앱에서도 빠르게)
  // 문서 그림 묶음·작성 안내 그림: 저장된 것 먼저 (오프라인에서도 바로)
  if (/\/(docs|guide|pdfjs|lib)\//.test(url.pathname) && !/index\.json$/.test(url.pathname)) {
    e.respondWith(caches.open(DOCS_CACHE).then(c => c.match(e.request).then(hit => hit || fetch(e.request).then(res => { if (res.ok) c.put(e.request, res.clone()); return res; }))));
    return;
  }
  // 문서 목록(index.json): 새 판 확인 → 안 되면 저장된 것
  if (/\/docs\/.+\/index\.json$/.test(url.pathname)) {
    e.respondWith(Promise.race([
      fetch(e.request, { cache: 'no-cache' }).then(res => { if (res.ok) { const copy = res.clone(); caches.open(DOCS_CACHE).then(c => c.put(url.pathname, copy)); } return res; }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))
    ]).catch(() => caches.open(DOCS_CACHE).then(c => c.match(url.pathname)).then(r => r || Response.error())));
    return;
  }
  // 네트워크 우선 → 실패하면 캐시 (배포 후 새 버전이 바로 반영되도록)
  e.respondWith(
    // 브라우저 HTTP 캐시(GitHub Pages 최대 10분)를 건너뛰고 항상 서버에 새 버전 확인
    // 기내 와이파이처럼 연결은 됐는데 인터넷이 안 되면 5초 뒤 저장된 화면으로 열기
    Promise.race([
      fetch(e.request, { cache: 'no-cache' }).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return res; }),
      new Promise((_, rej) => { if (e.request.mode === 'navigate' || /\.(html|js|css|json)$/.test(url.pathname)) setTimeout(() => rej(new Error('timeout')), 5000); })
    ]).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
