// Cabin Report service worker — 앱 화면은 오프라인에서도 열리게 캐시, 데이터 요청은 항상 네트워크
const CACHE = 'ccr-crew-v218';
const DOCS_CACHE = 'we-docs';   // 문서(Cabin Crew Notice · WE: Together · 작성 안내) — 앱을 업데이트해도 지우지 않음 → 오프라인에서도 보임
const ASSETS = ['./', 'index.html', 'style.css', 'common.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'logo-navy.png', 'symbol-white.png', 'symbol-navy.png'];
// 설치: 서버의 최신 파일로 저장 (브라우저 캐시 건너뜀) — 하나가 실패해도 나머지는 저장
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => Promise.all(ASSETS.map(u => fetch(new Request(u, { cache: 'reload' })).then(r => r.ok && c.put(u, r)).catch(() => {}))))); self.skipWaiting(); });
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
  // 앱 화면(index.html): 네트워크 우선 — 단, 2.5초 안에 안 오면 저장된 화면을 바로 열고 새 판은 뒤에서 저장 (새로고침해도 멈추지 않게)
  const fresh = () => fetch(e.request, { cache: 'no-cache' }).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return res; });
  if (e.request.mode === 'navigate' || /\/(index\.html)?$/.test(url.pathname)) {
    const net = fresh();
    e.respondWith(new Promise(resolve => {
      let done = false; const fin = r => { if (!done && r) { done = true; resolve(r); } };
      const fallback = () => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')).then(r => r ? fin(r) : net.then(fin, () => fin(Response.error())));
      const t = setTimeout(fallback, 2500);
      net.then(r => { clearTimeout(t); fin(r); }, () => { clearTimeout(t); fallback(); });
    }));
    e.waitUntil(net.catch(() => {}));
    return;
  }
  // 그 밖의 앱 파일(css·js·그림·manifest): 저장된 것 바로 → 뒤에서 새 판 저장 (다음 실행 때 반영)
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => {
    const net = fresh();
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net.catch(() => caches.match('index.html'));
  }));
});
