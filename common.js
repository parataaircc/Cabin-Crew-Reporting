/* =========================================================
   Cabin Crew Reporting — 공통 설정 / 저장소 / API
   ========================================================= */

const CONFIG = {
  // ▼ Apps Script 웹앱 URL 2개 — 비워두면 '데모 모드'(이 기기에만 저장)로 동작합니다.
  API_URL: 'https://script.google.com/macros/s/AKfycbzpg2VGaYNQ8bbGMFi-P2j2whT0r8NumD4MfMYysfMyP3dR5-qNy2vAir33xIK4-H59fg/exec',          // Cabin Report용 (apps-script/cabin-report)
  SELFDEV_API_URL: 'https://script.google.com/macros/s/AKfycbz4UVZODT2KZQSOrYKGb9piKbWsmpkvv5lWn4onQMVPhumDFkUVtN6j5l6FV4HIbf4uZQ/exec',  // 자기계발용 (apps-script/self-dev)

  // ▼ 관리자 화면 위치 — 같은 저장소의 admin 폴더 (바꿀 필요 없음)
  ADMIN_URL: 'admin/',

  // 카테고리 — subs가 있으면 세부 구분을 한 번 더 선택
  CATEGORIES: [
    { id: 'Safety',  desc: 'Irregular 발생 · 작성: 객실사무장' },
    { id: 'Service', desc: 'L.O.B · DFS · MEAL · 기물 등', subs: ['LOB', 'DFS', 'MEAL', 'B/C', 'ETC'] },
    { id: 'VOC',     desc: '불만 예상 / 경위 보고', subs: ['불만 예상', '불만 경위'] },
    { id: 'ETC',     desc: '비행 업무 관련 제안 · 특이사항' }
  ],

  // 보유 기체
  AIRCRAFT: [
    { hl: 'HL8709', type: 'A330-200' },
    { hl: 'HL8714', type: 'A330-200' },
    { hl: 'HL8768', type: 'A330-200' },
    { hl: 'HL8741', type: 'A320-200' },
    { hl: 'HL8742', type: 'A320-200' }
  ],

  // 관리자(조회) 부서 — id는 Apps Script의 비밀번호 키(PW_<id>)와 맞춰야 합니다
  TEAMS: [
    { id: 'QUALITY', name: '품질팀' },
    { id: 'SERVICE', name: '서비스표준팀' },
    { id: 'CABIN',   name: '객실승무팀' },
    { id: 'CATERING', name: '케이터링' },
    { id: 'PURSER',  name: '객실사무장' }   // 관리자 로그인 없음 — 참조 보고서는 작성자가 '객실사무장 보고 완료/미완료' 선택
  ],

  // 수신·참조 — 카테고리별 자동 적용 (수신: 조회·코멘트·제출 완료 / 참조: 조회만)
  // Apps Script(cabin-report/Code.gs)의 ROUTING과 같게 유지하세요
  ROUTING: {
    Safety:  { to: ['CABIN'], cc: ['QUALITY'] },
    Service: { to: ['CABIN'], cc: ['SERVICE', 'CATERING', 'PURSER'] },
    VOC:     { to: ['CABIN'], cc: ['PURSER'] },
    ETC:     { to: ['CABIN'], cc: [] }
  },

  // 자기계발 제출을 조회할 수 있는 부서
  SELFDEV_TEAMS: ['CABIN'],

  FLIGHT_PREFIX: 'WE',
  COCKPIT_DUTIES: ['PIC', 'FO'],
  CABIN_DUTIES: ['PUR', 'DP', 'L1', 'L2', 'R1', 'R2', 'CC'],

  MAX_PHOTOS: 10,
  PHOTO_MAX_EDGE: 1600,   // 긴 변 px — 업로드 전 자동 축소
  PHOTO_QUALITY: 0.8
};

const DEMO = !CONFIG.API_URL;          // Cabin Report 백엔드 미설정 → 데모
const DEMO_SD = !CONFIG.SELFDEV_API_URL; // 자기계발 백엔드 미설정 → 데모

/* ---------- IndexedDB (임시저장·전송대기·데모 저장소) ---------- */
const IDB = (() => {
  let dbp;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('cabin-report', 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        ['kv', 'outbox', 'demo'].forEach(s => { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s); });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      const out = fn(s);
      t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
      t.onerror = () => rej(t.error);
    });
  }
  return {
    get: (s, k) => tx(s, 'readonly', st => st.get(k)),
    set: (s, k, v) => tx(s, 'readwrite', st => st.put(v, k)),
    del: (s, k) => tx(s, 'readwrite', st => st.delete(k)),
    all: async (s) => {
      const db = await open();
      return new Promise((res, rej) => {
        const out = [];
        const c = db.transaction(s).objectStore(s).openCursor();
        c.onsuccess = () => { const cur = c.result; if (cur) { out.push({ key: cur.key, value: cur.value }); cur.continue(); } else res(out); };
        c.onerror = () => rej(c.error);
      });
    }
  };
})();

/* ---------- API ---------- */
async function api(action, payload = {}, target = 'cr') {
  // target: 'cr' = Cabin Report 백엔드, 'sd' = 자기계발 백엔드 (구글 시트·Apps Script가 서로 다름)
  const url = target === 'sd' ? CONFIG.SELFDEV_API_URL : CONFIG.API_URL;
  if (!url) return demoApi(target, action, payload);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // CORS preflight 회피
    body: JSON.stringify({ action, ...payload })
  });
  if (!res.ok) throw new Error('서버 응답 오류 (' + res.status + ')');
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || '요청 실패');
  return data;
}

/* 데모 모드: 서버 없이 같은 동작을 이 기기 안에서 흉내냅니다 (승무원 0000) */
async function demoApi(target, action, p) {
  await new Promise(r => setTimeout(r, 300));
  const teamOk = (team, pw) => !!pw && ADMIN_TEAMS().some(t => t.id === team); // 데모: 관리자 비밀번호는 확인하지 않음
  const canSee = r => { const rt = routeOf(r); return rt.to.includes(p.team) || rt.cc.includes(p.team); };
  const isReceiver = r => routeOf(r).to.includes(p.team);
  const crewOk = () => { if (p.password !== '0000') throw new Error('접속 비밀번호가 올바르지 않습니다'); };
  const strip = x => { const { _photoData, ...r } = x.value; return r; };
  const all = await IDB.all('demo');
  const isSD = x => x.value.kind === 'selfdev';
  const recent = r => Date.now() - new Date(r.submittedAt).getTime() < 14 * 864e5;
  const ld = v => { const d = new Date(v); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const toPhotos = (id, list, start) => (list || []).map((ph, i) => ({ id: id + '-p' + (start + i), name: ph.name, data: ph.data }));
  const getRec = async id => { const rec = await IDB.get('demo', id); if (!rec) throw new Error('보고서를 찾을 수 없습니다'); return rec; };
  if (action === 'login') { crewOk(); return { ok: true }; }
  if (action === 'adminLogin') { if (!teamOk(p.team, p.password)) throw new Error('부서와 비밀번호를 입력해 주세요'); return { ok: true }; }
  if (action === 'submit') {
    crewOk();
    const src = target === 'sd' ? p.data : p.report;
    if (target !== 'sd' && routeOf(src).cc.includes('PURSER') && !['완료', '미완료'].includes(src.purserReport)) throw new Error('객실사무장 보고 완료 / 미완료를 선택해 주세요');
    const dup = all.find(x => x.value.clientId === src.clientId);
    if (dup) return { ok: true, id: dup.value.id, duplicate: true };
    const id = (target === 'sd' ? 'SD' : 'CR') + Date.now() + Math.floor(Math.random() * 1000);
    const photos = toPhotos(id, src.photos, 1);
    const rec = target === 'sd'
      ? { kind: 'selfdev', id, clientId: src.clientId, name: src.name, empNo: src.empNo }
      : { ...src, id, comments: [] };
    await IDB.set('demo', id, { ...rec, status: 'submitted', submittedAt: new Date().toISOString(), photos: photos.map(x => ({ id: x.id, name: x.name })), photoCount: photos.length, _photoData: photos });
    return { ok: true, id };
  }
  /* 승무원: 내 제출 내역 (최근 2주) */
  if (action === 'myReports') { crewOk(); return { ok: true, reports: all.filter(x => !isSD(x)).map(strip).filter(r => r.reporter === p.name && String(r.empNo) === String(p.empNo) && recent(r)) }; }
  if (action === 'myItems') { crewOk(); return { ok: true, items: all.filter(isSD).map(strip).filter(r => r.name === p.name && String(r.empNo) === String(p.empNo) && recent(r)) }; }
  if (action === 'update' || action === 'addPhotos') {
    crewOk();
    const rec = await getRec(p.id);
    if ((rec.reporter || rec.name) !== p.name || String(rec.empNo) !== String(p.empNo)) throw new Error('본인이 제출한 내역만 수정할 수 있습니다');
    if (rec.status === 'done') throw new Error('관리자가 제출 완료 처리하여 수정할 수 없습니다');
    const add = toPhotos(rec.id, action === 'update' ? p.report.photos : p.photos, rec._photoData.length + 1);
    if (action === 'update') { const { photos, clientId, reporter, empNo, ...rest } = p.report; Object.assign(rec, rest); }
    rec._photoData = rec._photoData.concat(add);
    rec.photos = rec._photoData.map(x => ({ id: x.id, name: x.name })); rec.photoCount = rec.photos.length; rec.updatedAt = new Date().toISOString();
    await IDB.set('demo', rec.id, rec);
    return { ok: true, id: rec.id };
  }
  /* 관리자 */
  if (action === 'list') {
    if (!teamOk(p.team, p.password)) throw new Error('인증 실패');
    if (target === 'sd') {
      if (!CONFIG.SELFDEV_TEAMS.includes(p.team)) throw new Error('자기계발 조회 권한이 없습니다');
      return { ok: true, items: all.filter(isSD).map(strip).filter(r => (!p.from || ld(r.submittedAt) >= p.from) && (!p.to || ld(r.submittedAt) <= p.to)) };
    }
    return { ok: true, reports: all.filter(x => !isSD(x)).map(strip).filter(r => canSee(r) && (!p.from || r.date >= p.from) && (!p.to || r.date <= p.to)) };
  }
  if (action === 'photo') {
    if (!teamOk(p.team, p.password)) throw new Error('인증 실패');
    const rec = await getRec(p.reportId || p.id);
    if (rec.kind !== 'selfdev' && !canSee(rec)) throw new Error('사진 접근 권한이 없습니다');
    const ph = rec._photoData.find(x => x.id === p.fileId);
    if (!ph) throw new Error('사진 없음');
    return { ok: true, data: ph.data };
  }
  if (action === 'setStatus' || action === 'comment') {
    if (!teamOk(p.team, p.password)) throw new Error('인증 실패');
    const rec = await getRec(p.id);
    if (target !== 'sd' && !isReceiver(rec)) throw new Error(action === 'setStatus' ? '제출 완료 처리는 수신 부서만 할 수 있습니다' : '코멘트는 수신 부서만 남길 수 있습니다 (참조는 조회만 가능)');
    if (action === 'setStatus') {
      if (p.status === 'done') { rec.status = 'done'; rec.doneBy = teamName(p.team); rec.doneAt = new Date().toISOString(); }
      else { rec.status = 'submitted'; delete rec.doneBy; delete rec.doneAt; }
    } else {
      if (!String(p.text || '').trim()) throw new Error('코멘트를 입력해 주세요');
      rec.comments = (rec.comments || []).concat([{ team: teamName(p.team), text: String(p.text).trim(), at: new Date().toISOString() }]);
    }
    await IDB.set('demo', rec.id, rec);
    const { _photoData, ...out } = rec;
    return { ok: true, report: out, item: out };
  }
  throw new Error('알 수 없는 요청');
}

/* ---------- 유틸 ---------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const todayStr = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const ALPHAS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const normName = n => String(n || '').replace(/\s+/g, '');
// '김민지A' → { base: '김민지', alpha: 'A' } (한글 이름 뒤 알파벳 1자리 = 동명이인 구분)
const splitName = n => { const m = normName(n).match(/^([가-힣]{2,10})([A-Za-z])$/); return m ? { base: m[1], alpha: m[2].toUpperCase() } : { base: normName(n), alpha: '' }; };
const alphaOptions = sel => '<option value="">없음</option>' + ALPHAS.map(a => `<option${a === sel ? ' selected' : ''}>${a}</option>`).join('');
const ADMIN_TEAMS = () => CONFIG.TEAMS.filter(t => t.id !== 'PURSER');   // 관리자 로그인 부서 (객실사무장 제외)
const routeOf = r => CONFIG.ROUTING[r.category] || { to: ['CABIN'], cc: [] };
const routeText = r => { const rt = routeOf(r); return `수신 ${rt.to.map(teamName).join(', ')}${rt.cc.length ? ' · 참조 ' + rt.cc.map(teamName).join(', ') : ''}`; };
const catLabelOf = r => [r.category, r.subCategory, r.reportType].filter(Boolean).join(' · ');
const teamName = id => (CONFIG.TEAMS.find(t => t.id === id) || {}).name || id;

function toast(msg, type = '') {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.className = 'show ' + type;
  clearTimeout(t._h); t._h = setTimeout(() => t.className = '', 3200);
}

/* 사진 축소(JPEG) → dataURL */
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = CONFIG.PHOTO_MAX_EDGE;
      let { naturalWidth: w, naturalHeight: h } = img;
      if (Math.max(w, h) > max) { const k = max / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', CONFIG.PHOTO_QUALITY));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('이미지를 읽을 수 없습니다: ' + file.name)); };
    img.src = url;
  });
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

/* Cabin Report 양식 모양 (조회·인쇄·승무원 제출 내역 공용) */
const fmtDate = v => { if (!v) return ''; const d = new Date(v); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const statusPill = s => s === 'done' ? '<span class="pill done">제출 완료</span>' : '<span class="pill wait">제출 · 확인 전</span>';
function commentsHtml(r) {
  const list = r.comments || [];
  return list.length ? list.map(c => `<div class="cmt"><div class="cmt-h"><b>${esc(c.team)}</b> <span>${fmtDate(c.at)}</span></div><div class="pre">${esc(c.text)}</div></div>`).join('')
    : '<div class="hint">아직 관리자 코멘트가 없습니다</div>';
}
function renderReportSheet(r, opt = {}) {
  const crew = list => (list || []).filter(c => c.duty || c.name).map(c => esc(`${c.duty || ''} ${c.name || ''}`.trim())).join(', ') || '-';
  const time2 = (a, b) => (a || b) ? `${esc(a || '--:--')} - ${esc(b || '--:--')}` : '';
  return `
  <div class="sheet">
    <div class="sheet-head"><div class="sheet-title"><img class="sheet-logo" src="logo-navy.png" alt="PARATA AIR"><h2>Cabin Report</h2></div>${statusPill(r.status)}</div>
    <table class="form-table">
      <tr><th>날짜</th><td>${esc(r.date)}</td><th>보고자</th><td>${esc(r.reporter)}${r.empNo ? ' (' + esc(r.empNo) + ')' : ''}</td></tr>
      ${r.category === 'Safety' ? `<tr><th>카테고리</th><td>${esc(catLabelOf(r))}</td><th>SSM 보고</th><td>${esc(r.ssm)}</td></tr>` : `<tr><th>카테고리</th><td colspan="3">${esc(catLabelOf(r))}</td></tr>`}
      <tr><th>수신 · 참조</th><td colspan="3">${esc(routeText(r))}</td></tr>
      ${r.purserReport ? `<tr><th>객실사무장<br>보고</th><td colspan="3"><b class="${r.purserReport === '완료' ? 'ok-t' : 'warn-t'}">${esc(r.purserReport)}</b></td></tr>` : ''}
      <tr><th>제목</th><td colspan="3">${esc(r.title)}</td></tr>
      <tr><th>HL No.</th><td>${esc(r.hlNo)}</td><th>승객수</th><td>${esc(r.pax)}</td></tr>
      <tr><th>FLT No.</th><td>${esc(r.fltNo)}</td><th>Sector</th><td>${esc(r.sector)}</td></tr>
      <tr><th>STD-STA</th><td>${time2(r.std, r.sta)}</td><th>ATD-ATA</th><td>${time2(r.atd, r.ata)}</td></tr>
      <tr><th>Duty + Cockpit<br>/ Cabin Crew</th><td colspan="3"><div><b>Cockpit</b> ${crew(r.cockpit)}</div><div><b>Cabin</b> ${crew(r.cabin)}</div></td></tr>
      <tr><th>내용</th><td colspan="3" class="pre">${esc(r.content)}</td></tr>
      <tr><th>기타<br>(증빙자료)</th><td colspan="3"><div class="pre">${esc(r.etc)}</div>${opt.photos ? '<div class="sheet-photos" data-photos></div>' : (r.photoCount ? `<div class="hint">사진 ${r.photoCount}장 첨부</div>` : '')}</td></tr>
      ${opt.comments === false ? '' : `<tr><th>관리자<br>코멘트</th><td colspan="3">${commentsHtml(r)}</td></tr>`}
    </table>
    <div class="sheet-foot">제출일 ${fmtDate(r.submittedAt)}${r.updatedAt ? ' · 수정 ' + fmtDate(r.updatedAt) : ''}${r.status === 'done' ? ' · 제출 완료 ' + fmtDate(r.doneAt) + (r.doneBy ? ' (' + esc(r.doneBy) + ')' : '') : ''}</div>
  </div>`;
}

/* =========================================================
   Cabin Report 작성 방법 (객실승무팀 작성 안내서 기준)
   key: 'Safety' / 'Service|LOB' 형식 — types: 구분, title: 제목 양식, items: 작성 항목, evidence: 필수 증빙(사진 1장 이상 필수)
   ========================================================= */
const GUIDE = {
  'Safety': { who: '객실사무장', note: 'Irregular 발생(비상·비정상 상황 등) · SSM 보고 대상은 SSM 작성 여부 기재', types: [
    { id: 'DLY', title: '___로 인한 지연 건', items: ['STA+30분 초과 (Touch Down 기준)', '지연 사유 및 절차 이행 내용', '해당 편수 특이사항 발생 여부'],
      tips: ['항로 혼잡으로 인한 간격 분리로 단순 지연만 발생한 경우 STA+1시간 이상일 때 보고', '연속 비행에서 선행편 지연으로 후속편까지 연쇄 지연된 경우 하나의 보고서로 통합 가능 (기내 특이사항 없는 단순 지연에 한함)', '필요 시 불만 예상 보고서도 함께 작성'] },
    { id: 'Irregular', title: "'___'로 인한 Irregular 내용 보고 건", items: ['비상·비정상 상황 등', '지연 사유 및 절차 이행 내용', '해당 편수 특이사항 발생 여부'],
      tips: ['특이사항 없는 Go-around는 작성 불요', '필요 시 불만 예상 보고서도 함께 작성'] } ] },
  'Service|LOB': { who: '담당승무원', note: 'L.O.B 운영 특이사항 및 제안', types: [
    { id: 'Loss', title: '상품명 Loss 처리 건', evidence: 'Loss 상품 사진',
      items: ['Lounge On Board 상품 Loss 배경 및 사유', 'Loss 처리한 상품명 및 수량 (제외: 치킨, 고명, 들기름 막국수)', '처리 내용: 1) Loss 상품 처리 내용 2) Seal 인수인계서 작성 여부'] },
    { id: 'POS 오류 및 시재금 오탑재', title: '[POS/시재금] 오류 건',
      items: ['최초 발견된 시점', 'POS 작동 시 오류가 발생된 시점 (사진 첨부 권장)', '시재금 오탑재 시 잘못 탑재된 금액', '처리 내용: 1) 수기 판매 여부 2) 케이터링 인수인계서 작성 여부'] } ],
    tips: ['L.O.B 관련 추가 특이사항이 발생한 경우 자세하게 작성', '필요 시 불만 예상 보고서도 함께 작성'] },
  'Service|DFS': { who: '담당승무원', note: 'DFS 기내 면세 운영 특이사항 및 제안', types: [
    { id: 'Loss', title: '상품명 Loss 처리 건', evidence: 'Loss 상품 사진',
      items: ['기내 면세 상품 Loss 배경 및 사유', '처리 내용: 1) Loss 상품 처리 내용 2) DFS 인수인계서 작성 여부'] },
    { id: '예약 상품 미탑재', title: '예약 상품 미탑재 건', evidence: '승객용 예약지 사진',
      items: ['기내 면세 예약지 확인 내용', '승객 정보 (좌석 번호 / 영문 성함), 예약 정보 (예약 날짜 / 상품 및 수량)', '처리 내용: DFS 인수인계서 작성 여부'] },
    { id: 'POS 오류 및 시재금 오탑재', title: '[POS/시재금] 오류 건',
      items: ['최초 발견된 시점', 'POS 작동 시 오류가 발생된 시점 (사진 첨부 권장)', '시재금 오탑재 시 잘못 탑재된 금액', '처리 내용: DFS 인수인계서 작성 여부'] } ],
    tips: ['DFS 관련 추가 특이사항이 발생한 경우 자세하게 작성', '필요 시 불만 예상 보고서도 함께 작성'] },
  'Service|MEAL': { who: '담당승무원', note: 'MEAL(Crew Meal, 사전 주문 기내식, B/C Meal) 운영 특이사항 및 제안', types: [
    { id: '과탑재', title: 'Meal Code, ___EA 과탑재 건', evidence: 'SMAN',
      items: ['해당편에 탑재된 사전 주문 기내식 총 수량', 'Meal List에 표출된 총 예약 수량', '과탑재 된 사전 기내식 종류 및 수량', '처리 내용: 사전 주문 기내식 과탑재 처리 내용 (하기 여부 등)'] },
    { id: '미탑재', title: '기내식 예약 확인 및 미탑재 건', evidence: 'SMAN, 예약 내역',
      items: ['사전 주문 기내식 구매 내역 자료 (구매 내역 및 기타 확인 가능 서류 등)', '승객 정보 (좌석 번호 / 영문 성함), 확인된 예약 기내식 종류 및 수량', '처리 내용: 1) 환불 안내 또는 L.O.B 대체품 제공 내역 2) 미탑재 상세 사유'] },
    { id: '승객 예약 주장', title: '기내식 예약 주장 건', evidence: 'SMAN',
      items: ['예약 주장하는 승객 정보 (좌석 번호 / 영문 성함)', '처리 내용: 1) 예약 확인 자료(결제 내역 사진 등) 및 SMAN 예약 내역 일치 여부 확인 2) 고객센터 안내'] },
    { id: '오제공/미제공', title: '기내식 [오제공/미제공] 건', evidence: 'SMAN',
      items: ['대상 승객 정보 (좌석 번호 / 영문 성함), 사전 기내식 종류 및 수량', '오제공/미제공 배경 및 원인', '객실승무원 처리 내용'] },
    { id: '변질 의심 및 이물질 발견', title: 'Meal Code, ___EA 이물질 발견/변질 의심 건', evidence: 'SMAN, 이물질 사진',
      items: ['승객 정보 (좌석 번호 / 영문 성함 / 연락처), 사전 주문 기내식 종류 및 수량', '변질 의심 상태 또는 발견된 이물질', '최초 발견된 시점 및 승객 반응', '처리 내용: 1) 환불 가능 및 고객센터 안내 2) L.O.B 대체품 제공 내역 3) 해당 기내식/이물질 POS Bag Container 내 보관 및 하기 (라면 지퍼백 활용)'],
      tips: ['이물질은 육안으로 확인 가능한 상세 사진 필수 — 해당 사진 촬영 및 이물질 인계 必'] } ],
    tips: ['사전 주문 기내식 관련 추가 특이사항이 발생한 경우 자세하게 작성', '필요 시 불만 예상 보고서도 함께 작성'] },
  'Service|B/C': { who: '담당승무원', note: 'B/C Meal 등 운영 특이사항 및 제안 (MEAL 작성 방법 참고)' },
  'Service|ETC': { who: '담당승무원', note: '기물 및 SVC 관련 특이사항 등' },
  'VOC': { who: '객실승무원', note: '불만 예상 / 경위 보고', titleBySub: { '불만 예상': "'___'으로 인한 승객 불만 예상 보고 건", '불만 경위': "'___'으로 인한 승객 불만 경위 보고 건" },
    subDesc: { '불만 예상': '승객이 공식적으로 불만을 제기할 것으로 예상되어 작성하는 보고서', '불만 경위': '승객이 공식적으로 불만을 제기하여 해당 편 객실승무원이 경위 파악 후 최종으로 작성하는 보고서' },
    items: ['불만이 발생된 특정 상황 및 시점', '불만 승객의 주요 불만 내용', '객실승무원 주요 조치 내용', '승객 응대 시 객실승무원의 응대 멘트', '기타 특이사항 내용 및 제안'],
    tips: ['불만 예상 보고서는 전 객실승무원 작성 가능하나, 해당 편 사무장에게 불만 예상 보고서 내용을 반드시 보고', '주관적인 판단 및 감정을 포함하지 않도록 주의', '불만 경위 요청 메일을 받은 경우 정확한 사실을 바탕으로 작성하여 안내된 기간 내에 회신'] },
  'ETC': { who: '객실승무원', note: '비행 업무 관련 제안 및 특이사항' }
};
const guideOf = (cat, sub) => GUIDE[cat + '|' + sub] || GUIDE[cat] || {};

/* 공통 지침 · 기한 */
const COMMON_RULES = [
  '객실 안전·보안·서비스 관련 근무 중 비상·비정상 상황 등 특이사항 발생 시, 비행 업무 관련 제안 사항이 있을 때, 기타 보고가 필요한 경우 작성',
  '주관적 판단·감정 없이 육하원칙에 따라 정확한 사실만 작성',
  '서술형이 아닌, 주요 내용을 명확하고 간결하게 작성',
  'CCOM / CCSM / CCAM에 따른 정확한 약어 및 용어 사용',
  '존칭을 사용하지 않으며, 내용 란에는 "Duty + 승무원" 형식으로 기재 (예: L1 승무원)',
  '제목만으로 보고 내용의 주제를 알 수 있도록 명확하고 간략하게 작성',
  '보고 내용을 증빙할 수 있는 자료(사진 등) 첨부 — 서류는 날짜·편명이 확인되도록 촬영',
  '승객 정보는 PM 기반: 좌석 / 성명(PM 표기 그대로) / 연령대 / 성별 / 특이사항 (예: 28K / KIM PARANG / 50대 / 남 / PETC)',
  '추가 조치가 필요할 경우 관련 부서에서 회신하며, 작성자는 회신 내용 확인 후 필요 시 후속 조치'
];
const DEADLINE_RULES = [
  '비행(INBOUND) 종료 후 <b>48시간 이내</b> 작성이 기본 원칙',
  'Layover 근무·비정상 상황으로 기간 내 작성이 어려우면 객실승무팀 보직승무원 1인에게 <b>유선으로 선 보고</b> (객실승무팀 공용 계정 메신저 사용 금지)',
  'SSM 보고 대상: 사고/준사고 <b>즉시</b>, 의무보고 대상 안전장애 <b>24시간 이내</b> (비행 종료 후)'
];
/* SSM (객실 안전보안) */
const SSM_OPTIONS = ['완료', '예정', '해당 없음'];
const SSM_RULES = [
  '<b>SSM 의무 보고의 경우, PIC와 보고 계획 및 내용을 반드시 공유</b>',
  '항공기 사고/준사고: 비행 종료 후 <b>즉시</b> · 의무보고 대상 안전장애: <b>24시간 이내</b> · 시간 내 어려우면 전자메일 등으로 우선 보고',
  'SSM: <a href="https://ssm.parataair.com/" target="_blank" rel="noopener">ssm.parataair.com</a> · 안전보안실 대표메일: air_safety@parataair.com',
  '<b>UTC 시간대로 작성</b> (UTC = KST − 9)'
];
const SSM_CRITERIA = [
  ['의무 보고 — 항공기 사고', ['사람의 사망, 중상 또는 행방불명 (탑승한 승객 및 승무원)', '항공기 구조물 강도·성능·비행 특성에 악영향을 미쳐 대수리 또는 구성품 교체가 요구되는 손상', '항공기의 위치를 파악할 수 없거나 접근 불가']],
  ['의무 보고 — 항공기 준사고', ['운항승무원이 신체·심리·정신 등의 영향으로 조종업무를 정상적으로 수행할 수 없는 경우', '운항 중 발동기에서 화재 발생', '조종실·객실·화물칸에서 화재·연기 발생 (소화기로 진화한 경우 포함)']],
  ['의무 보고 — 의무보고 대상 안전장애', ['지상 운항 중 항공기의 비정상적인 접촉 / 활주로·유도로·계류장 중대 손상 및 화재 / 항공교통관제업무 중단', 'Hard Landing / 이륙중단 RTO / 유도로 이탈 / 급유 중 다량의 기름 유출·연료 누출', '위험물 취급 관련 (부적절한 라벨링, 포장 등)', '경미한 화재·연기 (조종실·객실 연기·증기·유해가스, 조리기구·휴대전화 등 탑승자 물품의 경미한 화재/연기 — 단순 이물질 확인 시 제외, 화재경보시스템 작동 — 흡연·스프레이·수증기 등 요인 확인 시 제외)', '운항 중 화재경보시스템 오작동 / 대수리가 요구되는 구조손상', '고장·결함·기능장애로 결항, 항공기 교체, 회항 (기상 및 ATC 연결편 사유 제외)', '비상탈출 시스템·구성품·탈출용 장비 고장, 결함, 기능장애 또는 슬라이드 전개 (훈련·시험·정비 포함)', '객실 안전 우려: 여압 조절 실패, 비상 장비 탑재 누락, 비정상적 문·창문 열림', '승무원 임무 불능: (난기류 등 포함) 부상으로 업무수행 곤란, 신체·정신·건강·심리 사유로 교체/하기 위해 회항 또는 다른 공항 착륙', '항공기 손상 여부와 상관없이 조류충돌이 발생한 모든 경우']],
  ['의무 보고 — 기타 (회사 지정 포함)', ['항공안전법, 항공보안법, 사내규정 위반', '<b>1시간 이상의 지연</b>', '결항, 회항 등 비정상 운항', '항공 당국 및 관계기관(감독관) 점검 시 지적사항 발생 (이름, 소속, 점검사항 기재)', '국가 연계지표 및 회사 자체 지표 관련 이벤트 발생', '운항기술기준에 정한 의무 보고 항목 / 불법방해행위를 포함한 항공보안법 및 자체보안계획 등에 따른 사항']],
  ['자율 보고', ['객실 운영 중 인적·물적 손실 가능성', '비정상 운항 상황 발생 가능성', '규정·절차 불합리성 및 개선 의견', '안전을 저해할 수 있는 CRM 및 의사소통 문제', '국내외 항공 당국 및 관계 기관이 방문하여 항공기에 탑승한 경우 (제언, 의견 등)']],
  ['비밀 보고', ['본인의 오해·착각으로 인한 인적요인이 포함된 안전/보안 위해 요인 또는 사례', '타인의 업무절차에서 발견되는 비정상적 요소 및 위해 요인', '이미 보고된 내용에 대한 추가 보완 사항', '기타 안전 운항 및 사고 예방 의견·건의']]
];
const SSM_SERIOUS = ['사고로 부상을 입은 날부터 7일 이내 48시간을 초과하는 입원 치료가 필요한 부상', '골절 (코뼈·손가락·발가락 등 간단한 골절 제외)', '열상으로 인한 심한 출혈, 신경·근육 또는 힘줄 손상', '2~3도 화상 또는 신체 표면 5% 초과 화상 (7일 이내 48시간 초과 입원 치료가 필요한 경우)', '내장의 손상', '전염 물질이나 유해 방사선에 노출된 사실이 확인된 경우'];
