'use strict';
// 닉네임 · 공개 설정 · 친구 · 순위 (폰/PC 공용). 서버 쪽은 supabase.sql 의 cuber_* 함수.
// 앱은 Social.init(ui) 로 그리기 도구를 넘기고, 프로필 화면에 Social.mount(top, bottom) 으로 자리를 줌.
(function () {
  const AVATARS = ['', '🙂', '😎', '🦊', '🐱', '🐶', '🐼', '🐸', '🦁', '🐯', '🐧', '🐙', '🦄', '🔥', '⭐', '🧊', '🎲', '🚀'];
  const VIS = { public: '공개', friends: '친구만', private: '비공개' };
  const VIS_HINT = {
    public: '전체 순위에 올라가고, 누구나 내 기록을 볼 수 있어요.',
    friends: '전체 순위에는 안 나오고, 친구 순위와 친구에게만 기록이 보여요.',
    private: '아무도 내 기록을 볼 수 없고, 순위에도 안 나와요.',
  };
  const REQ_MSG = {
    sent: '친구 요청을 보냈어요', accepted: '친구가 됐어요', pending: '이미 요청을 보냈어요', already: '이미 친구예요',
    self: '나 자신이에요', not_found: '찾을 수 없어요', no_profile: '먼저 닉네임을 만들어 주세요', too_many: '보낸 요청이 너무 많아요. 나중에 다시 해 주세요',
  };
  const STATS_KEY = 'cubetimer.statsSig', PROMPT_KEY = 'cubetimer.loginPrompted', LATER_KEY = 'cubetimer.nickLater.';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let ui = null;                // { fmt, toast, open(html)→root, close(), canInterrupt(), getSessions(), reopen?(origin) }
  let top = null, bottom = null, rankEl = null, sheet = null, sheetKind = null, sheetCode = null, sheetOrigin = null;
  const st = { uid: null, me: undefined, friends: null, rank: null, rankLoading: false, kind: 'single', scope: 'all', error: '' };
  let draft = null, onboardShown = false, statsTimer = null, onboardTimer = null;

  const t = (v) => (v == null ? '-' : ui.fmt(v));
  const db = () => (window.CloudSync ? CloudSync.client() : null);
  async function rpc(name, args) {
    const c = db(); if (!c) throw new Error('not_logged_in');
    const { data, error } = await c.rpc(name, args || {});
    if (error) throw error;
    return data;
  }
  function errText(e) {
    const m = (e && (e.message || e.code)) || String(e);
    if (/nickname_length/.test(m)) return '닉네임은 2~12자예요';
    if (/private_account_public_records/.test(m)) return '비공개 계정은 기록을 공개할 수 없어요';
    if (/cuber_nick_len/.test(m)) return '닉네임에 쓸 수 없는 글자가 있어요';
    if (/showcase_invalid/.test(m)) return '올릴 수 없는 기록이에요';
    if (/no_profile/.test(m)) return '먼저 닉네임을 만들어 주세요';
    if (/Could not find the function|PGRST202|does not exist/.test(m)) return '서버 설정이 아직 안 됐어요 (supabase.sql 실행 필요)';
    if (/Failed to fetch|NetworkError|network/i.test(m)) return '인터넷 연결을 확인해 주세요';
    return m;
  }

  // ---------- 작은 조각들 ----------
  const avText = (c) => c.avatar || (c.nickname || '?').slice(0, 1);
  const av = (c, cls) => `<span class="soc-av ${cls || ''}">${esc(avText(c))}</span>`;
  const mainLabel = (s) => (s.main_kind === 'ao100' ? '최근 100회 평균' : s.main_kind === 'ao12' ? '최근 12회 평균' : '평균 기록');
  function summary(c) {
    const s = c.stats;
    if (!s) return c.record_visibility === 'private' ? '기록 비공개' : '친구에게만 공개';
    if (s.main != null) return `${s.main_kind || '평균'} ${t(s.main)}`;
    if (s.single != null) return `single ${t(s.single)}`;
    return '기록 없음';
  }
  function relBtn(c) {
    const code = esc(c.code);
    switch (c.relation) {
      case 'self': return '<span class="soc-tag">나</span>';
      case 'friend': return '<span class="soc-tag">친구</span>';
      case 'outgoing': return `<button type="button" class="soc-btn" data-soc="remove" data-code="${code}">요청 취소</button>`;
      case 'incoming': return `<button type="button" class="soc-btn primary" data-soc="accept" data-code="${code}">수락</button>`;
      default: return `<button type="button" class="soc-btn primary" data-soc="req" data-code="${code}">친구 요청</button>`;
    }
  }
  const personRow = (c, right) =>
    `<div class="soc-person" data-soc="view" data-code="${esc(c.code)}">${av(c)}<span class="soc-pn"><b>${esc(c.nickname)}</b><small>#${esc(c.code)} · ${summary(c)}</small></span><span class="soc-pr">${right || ''}</span></div>`;
  const seg = (act, opts, cur) => `<div class="soc-seg">${opts.map(([v, label, dis]) =>
    `<button type="button" data-soc="${act}" data-v="${esc(v)}" class="${String(cur) === v ? 'on' : ''}"${dis ? ' disabled' : ''}>${label}</button>`).join('')}</div>`;

  // ---------- 시트(폰) / 창(PC) ----------
  function openSheet(kind, html) {
    if (!sheetKind) sheetOrigin = rankEl && document.contains(rankEl) && rankEl.offsetParent ? 'rank' : top && document.contains(top) && top.offsetParent ? 'profile' : null;
    sheet = ui.open(`<div class="soc-sheet">${html}</div>`);
    sheet.onclick = onClick;
    sheetKind = kind;
  }
  function closeSheet() {
    const back = sheetOrigin && ui.reopen;
    const origin = sheetOrigin;
    sheet = null; sheetKind = null; sheetCode = null; sheetOrigin = null;
    if (back) ui.reopen(origin); else ui.close();
  }
  const sheetOpen = () => !!(sheet && sheetKind && document.contains(sheet.querySelector('.soc-sheet')));

  // ---------- 프로필 화면에 들어가는 부분 ----------
  function renderTop() {
    if (!top) return;
    const i = CloudSync.info();
    if (!i.available) {
      top.innerHTML = `<div class="soc-card"><div class="soc-who"><span class="soc-av big">나</span><div><b>나</b><small>기록은 이 기기에만 저장돼요</small></div></div></div>`;
      return;
    }
    if (i.status === 'out') {
      top.innerHTML = `<div class="soc-card"><div class="soc-who"><span class="soc-av big">?</span><div><b>게스트</b><small>로그인하면 기록이 계정에 저장되고, 닉네임·친구·순위를 쓸 수 있어요</small></div></div>
        <button type="button" class="soc-btn primary soc-block" data-soc="login">로그인</button></div>`;
      return;
    }
    if (st.error) {
      top.innerHTML = `<div class="soc-card"><p class="soc-hint">${esc(st.error)}</p><button type="button" class="soc-btn soc-block" data-soc="retry">다시 시도</button></div>`;
      return;
    }
    if (st.me === undefined) { top.innerHTML = '<div class="soc-card"><p class="soc-hint">불러오는 중…</p></div>'; return; }
    if (st.me === null) {
      top.innerHTML = `<div class="soc-card"><div class="soc-who"><span class="soc-av big">${esc((i.name || '?').slice(0, 1))}</span><div><b>닉네임을 만들어 주세요</b><small>닉네임을 만들면 친구를 추가하고 순위를 볼 수 있어요</small></div></div>
        <button type="button" class="soc-btn primary soc-block" data-soc="create">닉네임 만들기</button></div>`;
      return;
    }
    const m = st.me;
    top.innerHTML = `<div class="soc-card"><div class="soc-who">${av(m, 'big')}<div><b>${esc(m.nickname)}</b>
        <small><span class="soc-code">#${esc(m.code)}</span> <button type="button" class="soc-link" data-soc="copy">코드 복사</button></small>
        <small>계정 ${m.account_public ? '공개' : '비공개'} · 기록 ${VIS[m.record_visibility]}</small></div>
        <button type="button" class="soc-btn" data-soc="edit">편집</button></div>
        ${showcaseHTML(m.showcase, true)}${m.record_visibility === 'private' && Array.isArray(m.showcase) && m.showcase.length ? '<p class="soc-hint">기록이 비공개라 하이라이트는 나만 볼 수 있어요.</p>' : ''}</div>`;
  }

  // ---------- 하이라이트 (프로필에 올린 기록, 최대 3개) ----------
  const SHOW_MAX = 3;
  const scKey = (x) => `${x.d}|${x.t}`;
  const scTime = (x) => (x.p === -1 ? `DNF (${ui.fmt(x.t)})` : ui.fmt(x.t + (x.p === 2 ? 2000 : 0)) + (x.p === 2 ? '+' : ''));
  const scPick = (x) => ({ t: x.t, p: x.p || 0, s: x.s || '', c: x.c || '', d: x.d, ...(x.h ? { h: 1 } : {}), ...(Array.isArray(x.sp) ? { sp: x.sp } : {}) });
  function showcaseHTML(list, mine) {
    list = Array.isArray(list) ? list : [];
    if (!list.length) return mine ? `<div class="soc-show"><div class="soc-sub">하이라이트</div><p class="soc-hint">기록을 눌러 '하이라이트에 올리기'로 최대 ${SHOW_MAX}개까지 올릴 수 있어요.</p></div>` : '';
    return `<div class="soc-show"><div class="soc-sub">하이라이트${mine ? ` <small>${list.length}/${SHOW_MAX}</small>` : ''}</div>${list.map((x, i) => `<div class="soc-sc">
        <div class="soc-sc-top"><b>${esc(scTime(x))}</b><small>${x.d ? new Date(x.d).toLocaleDateString('ko-KR') : ''}${x.h ? ' · 손스크' : ''}</small>${mine ? `<button type="button" class="soc-link" data-soc="sc-del" data-v="${i}">내리기</button>` : ''}</div>
        ${x.c ? `<div class="soc-sc-c">${esc(x.c)}</div>` : ''}
        ${window.CubeExtras ? CubeExtras.phaseLine(x, ui.fmt) : ''}
        ${x.s ? `<div class="soc-sc-s">${x.h ? '손스크 + ' : ''}${esc(x.s)}</div>` : ''}</div>`).join('')}</div>`;
  }
  const isShowcased = (x) => !!(st.me && Array.isArray(st.me.showcase) && st.me.showcase.some((y) => scKey(y) === scKey(x)));
  async function saveShowcase(list) {
    st.me = await rpc('cuber_save_showcase', { p: list });
    renderTop();
    if (sheetOpen() && sheetKind === 'view' && sheetCode && st.me && sheetCode === st.me.code) openView(sheetCode);
  }
  async function toggleShowcase(x) {
    if (!db()) { ui.toast('로그인하면 하이라이트에 기록을 올릴 수 있어요'); return false; }
    if (!st.me) { ui.toast('먼저 프로필에서 닉네임을 만들어 주세요'); return false; }
    const cur = Array.isArray(st.me.showcase) ? st.me.showcase : [], on = isShowcased(x);
    if (!on && cur.length >= SHOW_MAX) { ui.toast(`하이라이트는 ${SHOW_MAX}개까지예요. 프로필에서 하나를 내려 주세요`); return false; }
    try {
      await saveShowcase(on ? cur.filter((y) => scKey(y) !== scKey(x)) : [...cur, scPick(x)]);
      ui.toast(on ? '하이라이트에서 내렸어요' : '하이라이트에 올렸어요');
      return true;
    } catch (e) { ui.toast(errText(e)); return false; }
  }

  function rankNote(r) {
    if (!st.me) return '닉네임을 만들면 순위에 올라갈 수 있어요.';
    if (st.me.record_visibility === 'private') return "내 기록이 '비공개'라서 순위에 안 나와요.";
    if (st.scope === 'all' && st.me.record_visibility !== 'public') return "내 기록을 '공개'로 하면 전체 순위에 올라가요.";
    if (st.kind === 'ao100') return '100회 이상 기록하면 ao100 순위에 올라가요.';
    return '기록하면 순위에 나와요.';
  }
  function renderBottom() {
    if (!bottom) return;
    if (!st.me || st.error) { bottom.innerHTML = ''; return; }
    const f = st.friends;
    let h = `<div class="soc-sec"><h3>친구${f ? ` <small>${f.friends.length}</small>` : ''}</h3><button type="button" class="soc-btn primary" data-soc="add">+ 친구 추가</button></div>`;
    if (!f) h += '<p class="soc-hint">불러오는 중…</p>';
    else {
      if (f.incoming.length) {
        h += `<div class="soc-sub">받은 요청</div><div class="soc-list">${f.incoming.map((c) => personRow(c,
          `<button type="button" class="soc-btn primary" data-soc="accept" data-code="${esc(c.code)}">수락</button> <button type="button" class="soc-btn" data-soc="decline" data-code="${esc(c.code)}">거절</button>`)).join('')}</div>`;
      }
      h += f.friends.length
        ? `<div class="soc-list">${f.friends.map((c) => personRow(c, '')).join('')}</div>`
        : '<p class="soc-hint">아직 친구가 없어요. 닉네임이나 친구 코드로 친구를 추가해 보세요.</p>';
      if (f.outgoing.length) {
        h += `<div class="soc-sub">보낸 요청</div><div class="soc-list">${f.outgoing.map((c) => personRow(c,
          `<button type="button" class="soc-btn" data-soc="remove" data-code="${esc(c.code)}">취소</button>`)).join('')}</div>`;
      }
    }
    bottom.innerHTML = h;
  }
  // ---------- 순위 화면 ----------
  function renderRank() {
    if (!rankEl) return;
    const i = CloudSync.info();
    if (!i.available || i.status === 'out') {
      rankEl.innerHTML = `<div class="soc-card soc-center"><div class="soc-trophy">🏆</div><b>로그인하면 순위를 볼 수 있어요</b>
        <p class="soc-hint">닉네임을 만들고 기록을 공개하면 전체 순위에, 친구와는 친구 순위에서 겨룰 수 있어요.</p>
        ${i.available ? '<button type="button" class="soc-btn primary soc-block" data-soc="login">로그인</button>' : ''}</div>`;
      return;
    }
    let h = `<div class="soc-rank-ctl">${seg('scope', [['all', '전체'], ['friends', '친구']], st.scope)}${seg('kind', [['single', 'single'], ['ao100', 'ao100']], st.kind)}</div>`;
    if (st.error) { rankEl.innerHTML = h + `<p class="soc-hint">${esc(st.error)}</p>`; return; }
    const r = st.rank;
    if (!r) { rankEl.innerHTML = h + '<p class="soc-empty">불러오는 중…</p>'; return; }
    // 내 순위 카드
    if (r.me) {
      h += `<div class="soc-mycard"><div><span>내 순위</span><b>${r.me.rank}<small>위</small></b></div>
        <div class="r"><span>${st.kind === 'single' ? 'single PB' : 'ao100 PB'}</span><b>${t(r.me.value)}</b><small>${r.count}명 중</small></div></div>`;
    } else {
      h += `<div class="soc-mycard muted"><p>${rankNote(r)}</p>${!st.me && st.me !== undefined ? '<button type="button" class="soc-btn primary" data-soc="create">닉네임 만들기</button>'
        : st.me && st.me.record_visibility !== 'public' && st.scope === 'all' && st.me.account_public ? '<button type="button" class="soc-btn primary" data-soc="edit">공개 설정</button>' : ''}</div>`;
    }
    const rows = r.rows;
    if (!rows.length) {
      h += `<div class="soc-empty">${st.scope === 'friends' ? '친구 중에 아직 순위에 오른 사람이 없어요.' : '아직 순위에 오른 사람이 없어요.'}</div>`;
      rankEl.innerHTML = h; return;
    }
    // 1~3위 시상대 (2·1·3 순서로 배치)
    const pod = (x, place) => x
      ? `<div class="pod p${place}${x.me ? ' me' : ''}" data-soc="view" data-code="${esc(x.code)}">${av(x, 'big')}<b class="nm">${esc(x.nickname)}</b><span class="val">${t(x.value)}</span><div class="block">${x.rank}</div></div>`
      : `<div class="pod p${place} empty"><div class="block"></div></div>`;
    h += `<div class="soc-podium${st.rankLoading ? ' loading' : ''}">${pod(rows[1], 2)}${pod(rows[0], 1)}${pod(rows[2], 3)}</div>`;
    if (rows.length > 3) {
      h += `<div class="soc-list soc-ranklist${st.rankLoading ? ' loading' : ''}">${rows.slice(3).map((x) => `<div class="soc-person${x.me ? ' me' : ''}" data-soc="view" data-code="${esc(x.code)}"><span class="soc-rank">${x.rank}</span>${av(x)}<span class="soc-pn"><b>${esc(x.nickname)}</b></span><span class="soc-pr"><b>${t(x.value)}</b></span></div>`).join('')}</div>`;
    }
    if (r.count > rows.length) h += `<p class="soc-hint">상위 ${rows.length}명까지 보여요 (전체 ${r.count}명)</p>`;
    rankEl.innerHTML = h;
  }
  function render() { if (ui) { renderTop(); renderBottom(); renderRank(); } }

  // ---------- 불러오기 ----------
  async function loadMe() {
    try { st.me = await rpc('cuber_me'); st.error = ''; } catch (e) { st.me = undefined; st.error = errText(e); }
    render();
  }
  async function loadRest() {
    if (!st.me) return;
    try {
      st.friends = await rpc('cuber_friends');
    } catch (e) { ui.toast(errText(e)); }
    render();
  }
  // 순위 다시 불러오기 (바꾸는 동안 이전 순위를 흐리게 보여줘서 깜빡이지 않게)
  let rankSeq = 0;
  async function loadRank() {
    if (!db()) { render(); return; }
    const my = ++rankSeq;
    st.rankLoading = true; renderRank();
    try {
      const r = await rpc('cuber_ranking', { kind: st.kind, scope: st.scope });
      if (my === rankSeq) st.rank = r;
    } catch (e) { if (my === rankSeq) ui.toast(errText(e)); }
    if (my === rankSeq) { st.rankLoading = false; renderRank(); }
  }
  const rankVisible = () => !!(rankEl && document.contains(rankEl) && rankEl.offsetParent);
  async function refresh() {
    if (!db()) { render(); return; }
    await loadMe();
    if (st.me) await loadRest();
  }

  // 내 기록 요약을 서버에 올림 (바뀌었을 때만). 3초 미만 기록은 빼고 계산.
  function pushStats() {
    clearTimeout(statsTimer);
    statsTimer = setTimeout(async () => {
      if (!st.me || !db() || CloudSync.info().status !== 'ok') return;   // 기록 동기화가 끝난 뒤에만 (덜 받은 기록으로 덮어쓰지 않게)
      const p = CubeProfile.compute(ui.getSessions(), { minMs: 3000 });
      const n = (v) => (v == null || v === Infinity || v > 3600000 ? null : Math.round(v));
      const body = { total: p.total, single: n(p.single), ao5: n(p.ao5pb), ao12: n(p.ao12pb), ao100: n(p.ao100pb), main: n(p.main.value), main_kind: p.main.kind || '' };
      const sig = st.uid + JSON.stringify(body);
      if (sig === localStorage.getItem(STATS_KEY)) return;
      try {
        await rpc('cuber_save_stats', { p: body });
        localStorage.setItem(STATS_KEY, sig);
        st.me = await rpc('cuber_me'); renderTop();
      } catch (e) { /* 다음 동기화 때 다시 */ }
    }, 1500);
  }

  // ---------- 편집 ----------
  function captureNick() { const n = sheet && sheet.querySelector('#socNick'); if (n && draft) draft.nickname = n.value; }
  function openEdit(first) {
    const m = st.me, i = CloudSync.info();
    draft = { first, nickname: m ? m.nickname : (i.name || '').trim().slice(0, 12), avatar: m ? m.avatar : '',
      acct: m ? m.account_public : false, vis: m ? m.record_visibility : 'friends' };   // 처음엔 계정 비공개 · 기록 친구만
    renderEdit();
  }
  function renderEdit() {
    const d = draft;
    if (!d.acct && d.vis === 'public') d.vis = 'friends';
    const first = (d.nickname || '?').trim().slice(0, 1) || '?';
    openSheet('edit', `<h2>${d.first ? '닉네임 만들기' : '프로필 편집'}</h2>
      ${d.first ? '<p class="soc-hint">닉네임을 만들면 친구를 추가하고 순위를 볼 수 있어요. 설정은 나중에 언제든 바꿀 수 있어요.</p>' : ''}
      <label class="soc-label" for="socNick">닉네임 <small>2~12자</small></label>
      <input class="soc-input" id="socNick" maxlength="12" autocomplete="off" value="${esc(d.nickname)}">
      <div class="soc-label">아바타</div>
      <div class="soc-avatars">${AVATARS.map((a) => `<button type="button" data-soc="pick-av" data-v="${esc(a)}" class="${a === d.avatar ? 'on' : ''}">${esc(a || first)}</button>`).join('')}</div>
      <div class="soc-label">계정</div>
      ${seg('acct', [['1', '공개'], ['0', '비공개']], d.acct ? '1' : '0')}
      <p class="soc-hint">${d.acct ? '닉네임 검색에 나오고, 누구나 친구 요청을 보낼 수 있어요.' : '검색에 나오지 않아요. 내 친구 코드를 아는 사람만 친구 요청을 보낼 수 있어요.'}</p>
      <div class="soc-label">기록</div>
      ${seg('vis', [['public', '공개', !d.acct], ['friends', '친구만'], ['private', '비공개']], d.vis)}
      <p class="soc-hint">${VIS_HINT[d.vis]}${d.acct ? '' : '<br>비공개 계정은 기록을 전체 공개할 수 없어요.'}</p>
      <p class="soc-hint">다른 사람에게 보이는 것: 닉네임, 아바타, 친구 코드, 그리고 허락한 경우 대표 평균·PB·총 솔브 수·최근 활동. 솔브 목록, 스크램블, 이메일은 보이지 않아요. 3초 미만 기록은 빼고 계산해요.</p>
      <div class="soc-actions"><button type="button" class="soc-btn" data-soc="close">${d.first ? '나중에' : '취소'}</button><button type="button" class="soc-btn primary" data-soc="save">저장</button></div>`);
  }
  async function saveProfile() {
    captureNick();
    const nick = draft.nickname.trim();
    if (nick.length < 2 || nick.length > 12) { ui.toast('닉네임은 2~12자예요'); return; }
    try {
      st.me = await rpc('cuber_save_profile', { p_nickname: nick, p_avatar: draft.avatar, p_account_public: draft.acct, p_record_visibility: draft.vis });
      st.error = '';
      ui.toast('저장했어요');
      closeSheet();
      localStorage.removeItem(STATS_KEY);
      pushStats(); render(); loadRest(); st.rank = null; if (rankVisible()) setTimeout(loadRank, 2000);
    } catch (e) { ui.toast(errText(e)); }
  }

  // ---------- 친구 추가 · 다른 사람 프로필 ----------
  function openAdd() {
    openSheet('add', `<h2>친구 추가</h2>
      <div class="soc-search"><input class="soc-input" id="socQ" placeholder="닉네임 또는 친구 코드" maxlength="20" autocomplete="off" enterkeyhint="search"><button type="button" class="soc-btn primary" data-soc="search">찾기</button></div>
      <p class="soc-hint">공개 계정은 닉네임으로, 비공개 계정은 친구 코드로 찾을 수 있어요.${st.me ? ` 내 코드 <b class="soc-code">#${esc(st.me.code)}</b> <button type="button" class="soc-link" data-soc="copy">복사</button>` : ''}</p>
      <div id="socResults"></div>`);
    sheet.querySelector('#socQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
  }
  let lastQuery = '';
  async function doSearch(again) {
    const box = sheet && sheet.querySelector('#socResults'); if (!box) return;
    const q = again ? lastQuery : sheet.querySelector('#socQ').value.trim();
    if (!q) return;
    lastQuery = q;
    if (!again) box.innerHTML = '<p class="soc-hint">찾는 중…</p>';
    try {
      const list = await rpc('cuber_search', { q });
      box.innerHTML = list && list.length
        ? `<div class="soc-list">${list.map((c) => personRow(c, relBtn(c))).join('')}</div>`
        : '<p class="soc-hint">찾을 수 없어요. 비공개 계정은 친구 코드로만 찾을 수 있어요.</p>';
    } catch (e) { box.innerHTML = `<p class="soc-hint">${esc(errText(e))}</p>`; }
  }
  async function openView(code) {
    let c;
    try { c = ((await rpc('cuber_search', { q: code })) || [])[0]; } catch (e) { ui.toast(errText(e)); return; }
    if (!c) { ui.toast('찾을 수 없어요'); return; }
    const s = c.stats, cd = esc(c.code);
    const cell = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`;
    const acts = {
      self: '<span class="soc-tag">나</span>',
      friend: `<span class="soc-tag">친구</span><button type="button" class="soc-btn" data-soc="remove" data-friend="1" data-code="${cd}">친구 삭제</button>`,
      outgoing: `<span class="soc-tag">요청을 보냈어요</span><button type="button" class="soc-btn" data-soc="remove" data-code="${cd}">요청 취소</button>`,
      incoming: `<button type="button" class="soc-btn primary" data-soc="accept" data-code="${cd}">친구 수락</button><button type="button" class="soc-btn" data-soc="decline" data-code="${cd}">거절</button>`,
      none: `<button type="button" class="soc-btn primary" data-soc="req" data-code="${cd}">친구 요청</button>`,
    };
    openSheet('view', `<div class="soc-view">${av(c, 'huge')}<h2>${esc(c.nickname)}</h2><div class="soc-code">#${cd}</div>
        <div class="soc-view-act">${acts[c.relation] || ''}</div></div>
      ${s ? `<div class="soc-main"><span>${mainLabel(s)}</span><b>${t(s.main)}</b></div>
        <div class="soc-grid">${cell('총 솔브', `${s.total}회`)}${cell('single PB', t(s.single))}${cell('ao5 PB', t(s.ao5))}${cell('ao12 PB', t(s.ao12))}${cell('ao100 PB', t(s.ao100))}${cell('최근 활동', s.last_active ? new Date(s.last_active).toLocaleDateString('ko-KR') : '-')}</div>`
        : `<p class="soc-empty">${c.record_visibility === 'private' ? '기록을 공개하지 않았어요' : '친구에게만 기록을 보여줘요'}</p>`}
      ${showcaseHTML(c.showcase, false)}
      <div class="soc-actions"><button type="button" class="soc-btn" data-soc="close">닫기</button></div>`);
    sheetCode = c.code;
  }
  // 친구 관련 작업 뒤 화면 새로고침
  async function afterFriendChange() {
    if (sheetOpen()) {
      if (sheetKind === 'view' && sheetCode) await openView(sheetCode);
      else if (sheetKind === 'add') await doSearch(true);
    }
    try { st.friends = await rpc('cuber_friends'); } catch (e) { /* 무시 */ }
    render();
  }

  // ---------- 로그인 · 회원가입 · 비밀번호 변경 ----------
  const AUTH_MSG = {
    bad_id: `아이디는 ${CloudSync.ID_RULE}예요`, bad_pw: '비밀번호는 6자 이상이에요',
    wrong: '아이디 또는 비밀번호가 틀렸어요', taken: '이미 있는 아이디예요', mismatch: '비밀번호 확인이 달라요',
    confirm_on: '서버 설정이 필요해요 (Supabase에서 Confirm email 끄기)', disabled: '아이디 로그인이 아직 꺼져 있어요 (Supabase에서 Email 켜기)',
    rate: '시도가 너무 많아요. 잠시 뒤에 다시 해 주세요', same_pw: '지금 비밀번호와 달라야 해요', network: '인터넷 연결을 확인해 주세요',
  };
  const authMsg = (e) => AUTH_MSG[e && e.code] || (e && e.message) || '실패했어요';
  let loginMode = 'in';
  function openLogin(mode) {
    loginMode = mode || 'in';
    const up = loginMode === 'up';
    openSheet('login', `<h2>${up ? '아이디 만들기' : '로그인'}</h2>
      ${up ? '' : `<button type="button" class="soc-btn soc-block soc-google" data-soc="google">Google로 로그인</button>
      <div class="soc-or"><span>또는 아이디로</span></div>`}
      <form class="soc-form" id="socAuth" novalidate>
        <label class="soc-label" for="socId">아이디${up ? ` <small>${CloudSync.ID_RULE}</small>` : ''}</label>
        <input class="soc-input" id="socId" name="username" maxlength="20" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false">
        <label class="soc-label" for="socPw">비밀번호${up ? ' <small>6자 이상</small>' : ''}</label>
        <input class="soc-input" id="socPw" type="password" autocomplete="${up ? 'new-password' : 'current-password'}">
        ${up ? `<label class="soc-label" for="socPw2">비밀번호 확인</label>
        <input class="soc-input" id="socPw2" type="password" autocomplete="new-password">
        <p class="soc-hint">비밀번호를 잊으면 직접 찾을 수 없어요. 관리자에게 문의해 주세요.</p>` : ''}
        <p class="soc-err" id="socAuthErr"></p>
        <button type="submit" class="soc-btn primary soc-block" id="socAuthGo">${up ? '가입하고 로그인' : '로그인'}</button>
      </form>
      <p class="soc-hint soc-switch">${up ? '이미 아이디가 있나요? <button type="button" class="soc-link" data-soc="login-in">로그인</button>'
        : '아이디가 없나요? <button type="button" class="soc-link" data-soc="login-up">아이디 만들기</button>'}</p>
      <div class="soc-actions"><button type="button" class="soc-btn" data-soc="close">닫기</button></div>`);
    sheet.querySelector('#socAuth').addEventListener('submit', (e) => { e.preventDefault(); submitAuth(); });
  }
  async function submitAuth() {
    const f = sheet && sheet.querySelector('#socAuth'); if (!f) return;
    const v = (s) => (f.querySelector(s) ? f.querySelector(s).value : '');
    const err = f.querySelector('#socAuthErr'), go = f.querySelector('#socAuthGo');
    const id = CloudSync.normId(v('#socId')), pw = v('#socPw'), up = loginMode === 'up';
    err.textContent = '';
    try {
      if (up && pw !== v('#socPw2')) throw Object.assign(new Error(), { code: 'mismatch' });
      go.disabled = true;
      if (up) await CloudSync.signUpWithId(id, pw); else await CloudSync.signInWithId(id, pw);
      localStorage.setItem(PROMPT_KEY, '1');
      closeSheet();
      ui.toast(up ? `${id} 가입 완료!` : '로그인됐어요');
    } catch (e) {
      if (sheet && document.contains(err)) err.textContent = authMsg(e);
    } finally { if (go) go.disabled = false; }
  }
  function openPassword() {
    openSheet('pw', `<h2>비밀번호 변경</h2>
      <form class="soc-form" id="socPwForm" novalidate>
        <input type="text" name="username" autocomplete="username" value="${esc(CloudSync.info().loginId)}" hidden>
        <label class="soc-label" for="socOld">지금 비밀번호</label>
        <input class="soc-input" id="socOld" type="password" autocomplete="current-password">
        <label class="soc-label" for="socNew">새 비밀번호 <small>6자 이상</small></label>
        <input class="soc-input" id="socNew" type="password" autocomplete="new-password">
        <label class="soc-label" for="socNew2">새 비밀번호 확인</label>
        <input class="soc-input" id="socNew2" type="password" autocomplete="new-password">
        <p class="soc-err" id="socPwErr"></p>
        <div class="soc-actions"><button type="button" class="soc-btn" data-soc="close">취소</button><button type="submit" class="soc-btn primary" id="socPwGo">변경</button></div>
      </form>`);
    sheet.querySelector('#socPwForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.currentTarget, err = f.querySelector('#socPwErr'), go = f.querySelector('#socPwGo');
      const o = f.querySelector('#socOld').value, n = f.querySelector('#socNew').value;
      err.textContent = '';
      if (n !== f.querySelector('#socNew2').value) { err.textContent = AUTH_MSG.mismatch; return; }
      go.disabled = true;
      try {
        await CloudSync.changePassword(o, n);
        closeSheet(); ui.toast('비밀번호를 바꿨어요');
      } catch (x) { err.textContent = x.code === 'wrong' ? '지금 비밀번호가 틀렸어요' : authMsg(x); }
      finally { go.disabled = false; }
    });
  }

  // ---------- 처음 안내 ----------
  function openLoginPrompt() {
    openSheet('login', `<h2>로그인을 추천해요</h2>
      <p class="soc-text">로그인하지 않으면 기록이 <b>이 기기(브라우저)에만</b> 저장돼요. 브라우저 데이터를 지우거나, 앱을 지우거나, 기기를 바꾸면 기록이 사라질 수 있어요.</p>
      <p class="soc-text">로그인하면 기록과 PB가 계정에 저장되고, 닉네임·친구·순위도 쓸 수 있어요.</p>
      <div class="soc-actions"><button type="button" class="soc-btn" data-soc="close">나중에</button><button type="button" class="soc-btn primary" data-soc="login">로그인</button></div>`);
  }
  function maybeLoginPrompt() {
    if (localStorage.getItem(PROMPT_KEY)) return;
    if (!ui.canInterrupt()) { setTimeout(maybeLoginPrompt, 3000); return; }
    if (CloudSync.info().status !== 'out') return;
    localStorage.setItem(PROMPT_KEY, '1');
    openLoginPrompt();
  }
  function maybeOnboard(tries) {
    clearTimeout(onboardTimer);
    if (onboardShown || st.me !== null || !db() || localStorage.getItem(LATER_KEY + st.uid)) return;   // '나중에' 누른 기기에선 자동으로 안 띄움
    if (!ui.canInterrupt()) { if ((tries || 0) < 20) onboardTimer = setTimeout(() => maybeOnboard((tries || 0) + 1), 3000); return; }
    onboardShown = true;
    openEdit(true);
  }

  // ---------- 클릭 ----------
  async function onClick(e) {
    const b = e.target.closest('[data-soc]'); if (!b || b.disabled) return;
    const act = b.dataset.soc, code = b.dataset.code, v = b.dataset.v;
    switch (act) {
      case 'login': openLogin('in'); break;
      case 'login-in': openLogin('in'); break;
      case 'login-up': openLogin('up'); break;
      case 'google': CloudSync.signIn(); break;
      case 'close':
        if (sheetKind === 'edit' && draft && draft.first && st.uid) localStorage.setItem(LATER_KEY + st.uid, '1');
        closeSheet(); break;
      case 'retry': st.error = ''; st.me = undefined; render(); refresh(); break;
      case 'create': openEdit(true); break;
      case 'edit': openEdit(false); break;
      case 'save': saveProfile(); break;
      case 'pick-av': captureNick(); draft.avatar = v; renderEdit(); break;
      case 'acct': captureNick(); draft.acct = v === '1'; renderEdit(); break;
      case 'vis': captureNick(); draft.vis = v; renderEdit(); break;
      case 'copy':
        try { await navigator.clipboard.writeText('#' + st.me.code); ui.toast('친구 코드를 복사했어요'); }
        catch (err) { ui.toast('#' + st.me.code); }
        break;
      case 'add': openAdd(); break;
      case 'sc-del': {
        const list = [...((st.me && st.me.showcase) || [])]; list.splice(Number(v), 1);
        try { await saveShowcase(list); ui.toast('하이라이트에서 내렸어요'); } catch (err) { ui.toast(errText(err)); }
        break;
      }
      case 'search': doSearch(); break;
      case 'view': openView(code); break;
      case 'scope': if (st.scope !== v) { st.scope = v; st.rank = null; renderRank(); loadRank(); } break;
      case 'kind': if (st.kind !== v) { st.kind = v; st.rank = null; renderRank(); loadRank(); } break;
      case 'req':
        try { ui.toast(REQ_MSG[await rpc('cuber_friend_request', { p_code: code })] || '완료'); } catch (err) { ui.toast(errText(err)); }
        afterFriendChange(); break;
      case 'accept': case 'decline':
        try { const r = await rpc('cuber_friend_respond', { p_code: code, p_accept: act === 'accept' }); ui.toast(r === 'accepted' ? '친구가 됐어요' : r === 'declined' ? '거절했어요' : '이미 처리된 요청이에요'); }
        catch (err) { ui.toast(errText(err)); }
        afterFriendChange(); if (act === 'accept') loadRank(); break;
      case 'remove': {
        const isFriend = b.dataset.friend === '1';
        if (isFriend && !confirm('친구를 삭제할까요?')) return;
        try { await rpc('cuber_friend_remove', { p_code: code }); ui.toast(isFriend ? '친구를 삭제했어요' : '요청을 취소했어요'); } catch (err) { ui.toast(errText(err)); }
        afterFriendChange(); if (isFriend) loadRank(); break;
      }
    }
  }

  // 로그인 상태가 바뀔 때마다
  function onStatus() {
    const i = CloudSync.info();
    if (!i.available || i.status === 'out') {
      if (st.uid) { st.uid = null; st.me = undefined; st.friends = st.rank = null; st.error = ''; onboardShown = false; }
      if (i.status === 'out') maybeLoginPrompt();
      render();
      return;
    }
    const uid = CloudSync.userId();
    if (uid && uid !== st.uid) {
      st.uid = uid; st.me = undefined; st.friends = st.rank = null; st.error = '';
      render();
      loadMe().then(() => {
        if (rankVisible()) loadRank();
        if (st.me) { loadRest(); pushStats(); } else if (st.me === null) maybeOnboard();
      });
      return;
    }
    if (i.status === 'ok') pushStats();
  }

  window.Social = {
    init(u) { ui = u; CloudSync.onStatus(onStatus); },
    openLogin: (mode) => openLogin(mode),
    openPassword: () => openPassword(),
    // 하이라이트: 기록 상세 창의 '하이라이트에 올리기' 버튼
    showcaseAvailable: () => !!(window.CloudSync && CloudSync.info().available),
    isShowcased: (x) => isShowcased(x),
    toggleShowcase: (x) => toggleShowcase(x),
    mount(topEl, bottomEl) {
      top = topEl; bottom = bottomEl;
      top.onclick = onClick; bottom.onclick = onClick;
      render();
    },
    // 순위 화면 자리 (폰: 순위 탭, PC: 순위 창)
    mountRank(el) { rankEl = el; rankEl.onclick = onClick; renderRank(); },
    refreshRank() { renderRank(); return loadRank(); },
    render,
    refresh,
  };
})();
