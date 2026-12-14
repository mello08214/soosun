(() => {
  'use strict';
  const G = window.GAME;
  const $app = document.getElementById('app');
  const LOG_KEY = 'escape.log.v1';
  const DEV_KEY = 'escape.device.v1';
  const OFF_KEY = 'escape.clockOffset.v1';
  const TOTAL = G.items.length + 1; // 아이템 8개 + 마지막 문제
  const SYNC_EVERY_MS = 15000;
  const FB = G.firebase || {};
  const FB_ON = !!(FB.projectId && FB.apiKey);

  // ---------- 공통 ----------
  // tools/build.mjs 의 norm() 과 반드시 같아야 함
  const norm = (s) => String(s).normalize('NFC').replace(/\s+/g, '').toLowerCase();
  async function sha(s) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  const H = (kind, v) => sha(`${G.salt}|${kind}|${norm(v)}`);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
  const dur = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`; };
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

  let storageOk = true;
  function readJSON(key, def) {
    try { const v = localStorage.getItem(key); return v == null ? def : JSON.parse(v); } catch { return def; }
  }
  function writeJSON(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); storageOk = true; return true; }
    catch (e) { storageOk = false; toast('⚠ 기기에 기록을 저장하지 못했습니다. 진행요원에게 알려주세요.', 6000); return false; }
  }

  let device = readJSON(DEV_KEY, null);
  if (!device) { device = 'D-' + uid().replace(/-/g, '').slice(0, 8).toUpperCase(); writeJSON(DEV_KEY, device); }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  // ---------- 기록 (모든 진행 상태는 이 기록에서 계산됨) ----------
  const readLog = () => readJSON(LOG_KEY, []);
  const writeLog = (log) => writeJSON(LOG_KEY, log);

  function addEvent(type, data) {
    const log = readLog();
    const ev = { id: uid(), seq: log.length + 1, device, type, t: Date.now(), offset: readJSON(OFF_KEY, null), synced: false, ...data };
    log.push(ev);
    writeLog(log);
    setTimeout(sync, 0);
    return ev;
  }

  function deriveState(log) {
    let s = { team: null };
    for (const ev of log) {
      if (ev.type === 'login') {
        s = { team: ev.team, startedAt: ev.t, step: 0, solved: [], wrong: 0, wrongTotal: 0, finishedAt: null };
      } else if (!s.team || s.finishedAt || ev.type !== 'attempt' || ev.step !== s.step) {
        continue;
      } else if (ev.ok) {
        s.solved.push({ step: ev.step, loc: ev.loc, t: ev.t, answer: ev.input, attempts: s.wrong + 1 });
        s.wrong = 0;
        s.step++;
        if (s.step >= TOTAL) s.finishedAt = ev.t;
      } else {
        s.wrong++;
        s.wrongTotal++;
      }
    }
    return s;
  }
  const state = () => deriveState(readLog());

  // ---------- Firebase(Firestore) 전송 ----------
  // 경로: teams/team{N}/events/{시각_기기_순번}
  // 문서 id 가 기록마다 고정이라, 같은 기록을 여러 번 보내도 한 번만 저장됨 (두 번째부터는 409)
  let syncing = false;
  let lastSyncError = '';
  const docId = (e) => `${new Date(e.t).toISOString().replace(/[-:.]/g, '')}_${e.device}_${String(e.seq).padStart(4, '0')}`;
  const v = (x) =>
    x == null ? { nullValue: null }
    : typeof x === 'boolean' ? { booleanValue: x }
    : Number.isInteger(x) ? { integerValue: String(x) }
    : { stringValue: String(x) };
  const toDoc = (e) => ({
    fields: {
      type: v(e.type),
      team: v(e.team),
      mission: v(e.step == null ? null : e.step + 1),
      loc: v(e.loc ?? null),
      input: v(e.input ?? null),
      correct: v(e.ok ?? null),
      device: v(e.device),
      seq: v(e.seq),
      clientTime: { timestampValue: new Date(e.t).toISOString() },
      clientOffsetMs: v(e.offset ?? null),
    },
  });

  async function sendOne(e) {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FB.projectId)}/databases/(default)/documents/` +
      `teams/team${e.team}/events?documentId=${encodeURIComponent(docId(e))}&key=${encodeURIComponent(FB.apiKey)}`;
    const sentAt = Date.now();
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(toDoc(e)) });
    if (res.status === 409) return true; // 이미 저장된 기록
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try { msg += ' ' + ((await res.json()).error?.message || ''); } catch {}
      throw new Error(msg);
    }
    const j = await res.json().catch(() => ({}));
    if (j.createTime) writeJSON(OFF_KEY, Math.round(Date.parse(j.createTime) - (sentAt + Date.now()) / 2));
    return true;
  }

  async function sync() {
    updateStatus();
    if (!FB_ON || syncing || !navigator.onLine) return;
    syncing = true;
    try {
      for (let n = 0; n < 200; n++) {
        const next = readLog().find((e) => !e.synced);
        if (!next) break;
        await sendOne(next);
        const cur = readLog(); // 전송 중에 새로 생긴 기록을 잃지 않도록 다시 읽음
        const hit = cur.find((e) => e.id === next.id);
        if (hit) hit.synced = true;
        writeLog(cur);
        updateStatus();
      }
      lastSyncError = '';
    } catch (e) {
      lastSyncError = String(e && e.message ? e.message : e);
      console.warn('전송 실패 (기기에는 저장됨):', lastSyncError);
    } finally {
      syncing = false;
      updateStatus();
    }
  }

  function updateStatus() {
    const net = document.getElementById('netStatus');
    const sy = document.getElementById('syncStatus');
    net.textContent = navigator.onLine ? '온라인' : '오프라인';
    net.className = 'pill ' + (navigator.onLine ? 'ok' : 'warn');
    const log = readLog();
    const pending = log.filter((e) => !e.synced).length;
    if (!storageOk) { sy.textContent = '⚠ 기기 저장 실패'; sy.className = 'pill warn'; }
    else if (!FB_ON) { sy.textContent = `기기에 기록됨 ${log.length}건`; sy.className = 'pill'; }
    else if (pending) { sy.textContent = `기기에 저장됨 · 전송 대기 ${pending}건`; sy.className = 'pill warn'; }
    else { sy.textContent = '기록 모두 전송됨'; sy.className = 'pill ok'; }
  }

  // ---------- 페이지 이동 (#m1 ~ #m9, #end) ----------
  let busy = false;
  let justSolved = null; // 방금 맞힌 미션 (조각 등장 효과용)

  const maxPage = (s) => (s.finishedAt ? TOTAL - 1 : s.step);
  const hashOf = (p) => (p === 'end' ? '#end' : `#m${p + 1}`);
  function pageFromHash(s) {
    if (location.hash === '#end' && s.finishedAt) return 'end';
    const m = location.hash.match(/^#m(\d+)$/);
    if (m) { const i = Number(m[1]) - 1; if (i >= 0 && i <= maxPage(s)) return i; }
    return s.finishedAt ? 'end' : s.step;
  }
  function go(p) {
    if (location.hash !== hashOf(p)) location.hash = hashOf(p); // hashchange → render
    else render();
  }
  window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

  // ---------- 화면 ----------
  function toast(msg, ms = 2500) {
    const el = document.getElementById('toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (el.hidden = true), ms);
  }

  function tick() {
    const s = state();
    const meta = document.getElementById('meta');
    if (!s.team) { meta.textContent = ''; return; }
    const end = s.finishedAt || Date.now();
    meta.textContent = `${s.team}팀 · ${dur(end - s.startedAt)}`;
  }

  function render() {
    const s = state();
    tick();
    updateStatus();
    if (!s.team) {
      if (location.hash) history.replaceState(null, '', location.pathname + location.search);
      return renderLogin();
    }
    const p = pageFromHash(s);
    if (location.hash !== hashOf(p)) history.replaceState(null, '', hashOf(p)); // 잘못된 주소는 고쳐 둠
    if (p === 'end') return renderFinal(s);
    return renderMission(s, p);
  }

  function renderLogin() {
    $app.innerHTML = `
      <div class="card">
        <h1>${esc(G.title)}</h1>
        <p class="muted">진행요원에게 받은 팀 코드를 입력하세요.</p>
        <form class="field" id="f">
          <input type="text" id="code" placeholder="팀 코드 (예: team1)" autocomplete="off" autocapitalize="off" spellcheck="false" required>
          <button class="btn" id="go">시작하기</button>
          <div class="msg bad" id="msg"></div>
        </form>
      </div>
      <p class="muted center" id="offlineReady">오프라인 준비 확인 중…</p>`;
    markOfflineReady();
    const f = document.getElementById('f');
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (busy) return;
      const code = document.getElementById('code').value;
      if (!norm(code)) return;
      busy = true;
      try {
        const team = G.teamHashes[await H('team', code)];
        if (team) {
          addEvent('login', { team });
          go(0);
        } else {
          const msg = document.getElementById('msg');
          msg.textContent = '코드가 올바르지 않습니다.';
          f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake');
        }
      } finally { busy = false; }
    };
  }

  function piecesHTML(s) {
    return `<div class="pieces">${G.items.map((ch, i) => {
      const got = i < s.solved.length;
      return `<div class="piece ${got ? 'got' : ''}">${got ? esc(ch) : ''}</div>`;
    }).join('')}</div>`;
  }

  // 위쪽: 진행 막대(누르면 그 미션으로) + 이전/다음
  function headerHTML(s, page) {
    const max = maxPage(s);
    const bars = Array.from({ length: TOTAL }, (_, i) => {
      const cls = [i < s.step ? 'done' : i === s.step ? 'now' : '', i === page ? 'here' : ''].join(' ');
      return i <= max ? `<button class="${cls}" data-go="${i}" aria-label="미션 ${i + 1}"></button>` : `<span class="${cls}"></span>`;
    }).join('');
    const prev = page === 'end' ? TOTAL - 1 : page > 0 ? page - 1 : null;
    const next = page === 'end' ? null : page < max ? page + 1 : page === TOTAL - 1 && s.finishedAt ? 'end' : null;
    const title = page === 'end' ? '결과' : page === TOTAL - 1 ? '마지막 미션' : `미션 ${page + 1} / ${TOTAL}`;
    return `
      <div class="card">
        <div class="progress">${bars}</div>
        <div class="nav">
          <button class="navbtn" ${prev == null ? 'disabled' : `data-go="${prev}"`}>◀ 이전</button>
          <h2>${title}</h2>
          <button class="navbtn" ${next == null ? 'disabled' : `data-go="${next}"`}>다음 ▶</button>
        </div>
        ${piecesHTML(s)}
      </div>`;
  }
  function bindGo() {
    $app.querySelectorAll('[data-go]').forEach((el) => {
      el.onclick = () => go(el.dataset.go === 'end' ? 'end' : Number(el.dataset.go));
    });
  }

  function renderMission(s, i) {
    const loc = G.routes[s.team][i];
    const p = G.puzzles[loc];
    const done = s.solved[i];
    const isLast = i === TOTAL - 1;
    let body;
    if (done) {
      const fresh = justSolved === i;
      body = `
        <div class="answer-box">
          ${fresh ? '<div class="answer-title">정답입니다!</div>' : ''}
          <div>입력한 정답 <b>${esc(done.answer)}</b></div>
          <div class="muted">${clock(done.t)} · 시도 ${done.attempts}회</div>
        </div>
        ${isLast ? '' : `
          <p class="muted center" style="margin:14px 0 0">획득한 조각 (${i + 1} / ${G.items.length})</p>
          <div class="big-piece ${fresh ? 'pop' : ''}">${esc(G.items[i])}</div>`}
        <button class="btn" data-go="${isLast ? 'end' : i + 1}">${isLast ? '탈출 결과 보기' : i + 1 === s.step ? '다음 미션 열기' : '다음 미션 ▶'}</button>
        ${!isLast && i + 1 === s.step ? '<p class="muted center">다음 메모를 열고, 메모가 가리키는 장소를 찾아가세요.</p>' : ''}`;
    } else {
      body = `
        <form class="field" id="f">
          <input type="text" id="ans" placeholder="정답 입력" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" required>
          <button class="btn">제출</button>
          <div class="msg" id="msg">${s.wrong ? `오답 ${s.wrong}회` : ''}</div>
        </form>`;
    }
    $app.innerHTML = `
      ${headerHTML(s, i)}
      <div class="card">
        <img class="note" id="note" src="${esc(p.image)}" alt="미션 메모">
        <p class="muted center">사진을 누르면 크게 볼 수 있어요</p>
        <div class="question">Q. ${esc(p.question)}</div>
        ${body}
      </div>`;
    justSolved = null;
    bindGo();
    document.getElementById('note').onclick = () => openZoom(p.image);

    const f = document.getElementById('f');
    if (!f) return;
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (busy) return;
      const input = document.getElementById('ans').value.trim();
      if (!norm(input)) return;
      busy = true;
      try {
        const cur = state();
        if (cur.team !== s.team || cur.step !== i) return render(); // 다른 탭에서 진행된 경우
        const ok = p.answerHashes.includes(await H('ans:' + loc, input));
        addEvent('attempt', { team: s.team, step: i, loc, input, ok });
        if (ok) {
          justSolved = i;
          render();
          const box = document.querySelector('.answer-box');
          if (box) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          const msg = document.getElementById('msg');
          msg.textContent = `오답입니다 (오답 ${s.wrong + 1}회)`;
          msg.className = 'msg bad';
          s.wrong++;
          f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake');
          document.getElementById('ans').select();
        }
      } finally { busy = false; }
    };
  }

  function renderFinal(s) {
    const rows = s.solved.map((r) => `<tr><td>${r.step + 1}</td><td>${esc(r.loc)}</td><td>${esc(r.answer)}</td><td>${clock(r.t)}</td><td>${r.attempts}회</td></tr>`).join('');
    $app.innerHTML = `
      ${headerHTML(s, 'end')}
      <div class="card center">
        <h1>탈출 성공!</h1>
        <p class="muted">${s.team}팀 · 총 ${dur(s.finishedAt - s.startedAt)}</p>
        <div class="final-msg">${esc(G.finalMessage)}</div>
      </div>
      <div class="card">
        <h2>기록</h2>
        <p class="muted">시작 ${clock(s.startedAt)} · 완료 ${clock(s.finishedAt)} · 오답 ${s.wrongTotal}회</p>
        <table><thead><tr><th>#</th><th>장소</th><th>정답</th><th>시각</th><th>시도</th></tr></thead><tbody>${rows}</tbody></table>
        <p class="muted" style="margin-top:10px">이 화면을 진행요원에게 보여주세요. 기기 ${esc(device)}</p>
      </div>`;
    bindGo();
  }

  // ---------- 기타 ----------
  function openZoom(src) {
    const z = document.getElementById('zoom');
    z.querySelector('img').src = src;
    z.hidden = false;
  }
  document.querySelector('#zoom .zoom-close').onclick = () => (document.getElementById('zoom').hidden = true);

  function markOfflineReady() {
    const el = document.getElementById('offlineReady');
    if (!el) return;
    if (!('serviceWorker' in navigator)) { el.textContent = '이 브라우저는 오프라인 모드를 지원하지 않아요. 인터넷이 필요합니다.'; return; }
    navigator.serviceWorker.ready.then(() => {
      const e2 = document.getElementById('offlineReady');
      if (e2) e2.textContent = '✓ 오프라인 준비 완료 — 이제 인터넷 없이도 진행할 수 있어요';
    });
  }

  window.addEventListener('online', () => { sync(); updateStatus(); });
  window.addEventListener('offline', updateStatus);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  // 같은 기기 다른 탭에서 진행된 경우에만 다시 그림 (입력 중인 글자 보존)
  let lastKey = '';
  const stateKey = () => { const s = state(); return `${s.team}|${s.step}|${s.finishedAt}`; };
  window.addEventListener('storage', (e) => {
    if (e.key !== LOG_KEY) return;
    const k = stateKey();
    if (k !== lastKey) { lastKey = k; render(); } else updateStatus();
  });
  lastKey = stateKey();
  setInterval(tick, 1000);
  setInterval(sync, SYNC_EVERY_MS);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!window.crypto || !crypto.subtle) {
    $app.innerHTML = '<div class="card"><h2>⚠ 실행할 수 없는 환경</h2><p>https 주소로 접속해 주세요.</p></div>';
    return;
  }
  try { localStorage.setItem('escape.test', '1'); localStorage.removeItem('escape.test'); }
  catch { storageOk = false; toast('⚠ 이 브라우저는 기록 저장이 막혀 있습니다 (사생활 보호 모드?). 일반 모드로 열어주세요.', 8000); }
  render();
  sync();
})();
