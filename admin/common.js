/* =========================================================
   Cabin Crew Reporting — 공통 설정 / 저장소 / API
   ========================================================= */

const CONFIG = {
  // ▼ Apps Script 웹앱 URL 2개 — 비워두면 '데모 모드'(이 기기에만 저장)로 동작합니다.
  API_URL: 'https://script.google.com/macros/s/AKfycbwHHhk_idFq3PRZflg2ztaeP7f_KKHNI10nG_FIw4q1-v4knt-_VUrDXnBfWfvxFOjWjw/exec',          // Cabin Report용 (apps-script/cabin-report)
  SELFDEV_API_URL: 'https://script.google.com/macros/s/AKfycbxLqYkJIUZGKRkwanojXK40LkRTXuM6vRMJ4s449QUHTeCfpwCNaoFcHfS9t55BzcvyWw/exec',  // 자기계발용 (apps-script/self-dev)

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
/* SSM (객실 안전보안) */
const SSM_OPTIONS = ['완료', '예정', '해당 없음'];
