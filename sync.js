'use strict';
// cubetimer 클라우드 동기화 (Supabase + Google 로그인). 폰/PC 버전이 같이 씀.
// 동기화 대상: sessions(기록·PB는 여기서 계산됨) + current. 설정은 기기마다 따로.
(function () {
  const TABLE = 'cubetimer_data';
  const META_KEY = 'cubetimer.sync';   // { uid, rev, dirty }
  const listeners = [];
  let db = null, user = null, adapter = null;
  let status = 'off';                  // off(설정 없음) | out(로그아웃) | syncing | ok | error
  let errMsg = '', lastOk = 0;
  let pushTimer = null, retryTimer = null, running = false, again = false, applying = false, seq = 0;

  const loadMeta = () => { try { return JSON.parse(localStorage.getItem(META_KEY)) || {}; } catch (e) { return {}; } };
  const saveMeta = (m) => { try { localStorage.setItem(META_KEY, JSON.stringify(m)); } catch (e) { /* 무시 */ } };
  function setStatus(s, msg) { status = s; errMsg = msg || ''; if (s === 'ok') lastOk = Date.now(); listeners.forEach((f) => { try { f(); } catch (e) { /* 무시 */ } }); }

  // ---------- 합치기 ----------
  const solveKey = (x) => x.d + '|' + x.t + '|' + x.p + '|' + x.s;
  function clean(data) {
    const sessions = (data && Array.isArray(data.sessions) ? data.sessions : [])
      .filter((s) => s && typeof s.id === 'string')
      .map((s) => ({ id: s.id, name: String(s.name || '세션'), solves: (Array.isArray(s.solves) ? s.solves : []).filter((x) => x && typeof x.t === 'number') }));
    const current = sessions.some((s) => s.id === (data && data.current)) ? data.current : (sessions[0] && sessions[0].id);
    return { sessions, current };
  }
  // local + cloud → 둘 다 담은 새 데이터. 같은 id(없으면 같은 이름) 세션끼리 기록을 합치고 중복은 뺌.
  function merge(local, cloud) {
    const out = cloud.sessions.map((s) => ({ id: s.id, name: s.name, solves: s.solves.slice() }));
    const map = {};
    for (const ls of local.sessions) {
      let t = out.find((s) => s.id === ls.id) ||
        out.find((s) => s.name === ls.name && !local.sessions.some((o) => o.id === s.id));
      if (!t) {
        if (!ls.solves.length) continue;   // 빈 세션은 새로 만들지 않음
        t = { id: ls.id, name: ls.name, solves: [] };
        out.push(t);
      }
      map[ls.id] = t.id;
      const seen = new Map(t.solves.map((x, j) => [solveKey(x), j]));
      for (const x of ls.solves) {
        const k = solveKey(x);
        if (!seen.has(k)) { seen.set(k, t.solves.length); t.solves.push(x); continue; }
        // 같은 기록: 이 기기에서 단 코멘트·분할 기록은 살림 (새 객체로 바꿔서 서버와 달라진 걸 알 수 있게)
        const j = seen.get(k), y = t.solves[j];
        if ((x.c && x.c !== y.c) || (x.sp && !y.sp)) t.solves[j] = { ...y, ...(x.c ? { c: x.c } : {}), ...(x.sp && !y.sp ? { sp: x.sp } : {}) };
      }
      t.solves.sort((a, b) => a.d - b.d);
    }
    const cur = map[local.current] && local.sessions.find((s) => s.id === local.current && s.solves.length) ? map[local.current] : cloud.current;
    return clean({ sessions: out, current: cur });
  }
  const pack = (d) => ({ v: 1, sessions: d.sessions, current: d.current });
  const same = (a, b) => JSON.stringify(pack(a)) === JSON.stringify(pack(b));

  // ---------- 서버와 맞추기 ----------
  async function syncOnce() {
    const meta = loadMeta();
    const linked = meta.uid === user.id;
    const { data: row, error } = await db.from(TABLE).select('data,rev').eq('user_id', user.id).maybeSingle();
    if (error) throw error;
    const local = clean(adapter.get());

    if (!row) {                                   // 서버에 아직 없음 → 올리기
      const mySeq = seq;
      const { error: e2 } = await db.from(TABLE).insert({ user_id: user.id, data: pack(local), rev: 1 });
      if (e2) { if (e2.code === '23505') { again = true; return; } throw e2; }
      saveMeta({ uid: user.id, rev: 1, dirty: seq !== mySeq });
      return;
    }
    if (linked && row.rev === meta.rev) {         // 서버가 그대로 → 내 변경만 올리기
      if (meta.dirty) await push(local, row.rev);
      return;
    }
    const cloud = clean(row.data);
    const next = (linked && !meta.dirty) ? cloud : merge(local, cloud);   // 다른 기기에서만 바뀜 → 그대로 받기
    if (!same(next, local)) {
      applying = true;
      let ok = false;
      try { ok = adapter.apply(next); } finally { applying = false; }
      if (!ok) { clearTimeout(retryTimer); retryTimer = setTimeout(sync, 4000); return; }   // 타이머 도는 중 등 → 잠시 뒤 다시
    }
    if (same(next, cloud)) saveMeta({ uid: user.id, rev: row.rev, dirty: false });
    else await push(next, row.rev);
  }
  async function push(snapshot, rev) {
    const mySeq = seq;
    const { data, error } = await db.from(TABLE)
      .update({ data: pack(snapshot), rev: rev + 1, updated_at: new Date().toISOString() })
      .eq('user_id', user.id).eq('rev', rev).select('rev');
    if (error) throw error;
    if (!data || !data.length) { again = true; return; }   // 그새 다른 기기가 올림 → 다시 합치기
    const dirty = seq !== mySeq;
    saveMeta({ uid: user.id, rev: data[0].rev, dirty });
    if (dirty) schedulePush();
  }
  async function sync() {
    if (!db || !user || !adapter) return;
    if (running) { again = true; return; }
    running = true; setStatus('syncing');
    try {
      for (let i = 0; i < 5; i++) { again = false; await syncOnce(); if (!again) break; }
      setStatus('ok');
    } catch (e) {
      setStatus('error', (e && e.message) || String(e));
    } finally { running = false; }
  }
  function schedulePush() { clearTimeout(pushTimer); pushTimer = setTimeout(sync, 2500); }

  // ---------- 로그인 ----------
  const ID_DOMAIN = 'id.cubetimer.app';
  const loginId = (u) => { const e = (u && u.email) || ''; return e.endsWith('@' + ID_DOMAIN) ? e.slice(0, -ID_DOMAIN.length - 1) : ''; };
  const codeErr = (code) => Object.assign(new Error(code), { code });
  function authErr(e) {
    const m = `${(e && e.code) || ''} ${(e && e.message) || ''}`;
    if (/invalid_credentials|Invalid login credentials/i.test(m)) return codeErr('wrong');
    if (/user_already_exists|already registered/i.test(m)) return codeErr('taken');
    if (/email_not_confirmed|not confirmed/i.test(m)) return codeErr('confirm_on');
    if (/provider_disabled|signup_disabled|logins are disabled|Signups not allowed/i.test(m)) return codeErr('disabled');
    if (/same_password|should be different/i.test(m)) return codeErr('same_pw');
    if (/weak_password|at least/i.test(m)) return codeErr('bad_pw');
    if (/rate|too many|429/i.test(m)) return codeErr('rate');
    if (/fetch|network/i.test(m)) return codeErr('network');
    return codeErr((e && e.message) || 'error');
  }
  async function idAuth(fn, id, pw) {
    if (!db) throw codeErr('disabled');
    id = String(id || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{4,20}$/.test(id)) throw codeErr('bad_id');
    if (String(pw || '').length < 6) throw codeErr(fn === 'signUp' ? 'bad_pw' : 'wrong');
    try { return await db.auth[fn]({ email: `${id}@${ID_DOMAIN}`, password: pw }); }
    catch (e) { throw authErr(e); }
  }
  function setUser(u) {
    if (u && u.is_anonymous) {                    // 예전 게시판의 손님 계정은 로그인으로 치지 않음
      db.auth.signOut({ scope: 'local' }).catch(() => {});
      u = null;
    }
    const changed = (u && u.id) !== (user && user.id);
    user = u || null;
    if (!user) { setStatus('out'); return; }
    if (changed || status === 'out') sync();
  }

  window.CloudSync = {
    // adapter: { get() → {sessions,current}, apply({sessions,current}) → 적용했으면 true }
    async start(ad) {
      adapter = ad;
      if (!window.supabase || !window.SUPABASE_URL || !window.SUPABASE_ANON_KEY) { setStatus('off'); return; }
      try {
        db = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY,
          { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
        const { data } = await db.auth.getSession();
        setUser(data.session && data.session.user);
        // 콜백 안에서 바로 Supabase를 부르면 멈출 수 있어 다음 차례로 미룸
        db.auth.onAuthStateChange((_ev, session) => setTimeout(() => setUser(session && session.user), 0));
      } catch (e) { setStatus('error', e.message); }
      document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
      addEventListener('online', sync);
    },
    changed() {                                   // 기록이 바뀔 때마다 앱이 부름
      if (applying) return;
      seq++;
      const m = loadMeta(); m.dirty = true; saveMeta(m);
      if (user) schedulePush();
    },
    signIn() {
      if (!db) return Promise.resolve();
      return db.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } });
    },
    // ---- 아이디·비밀번호 계정 ----
    // Supabase는 이메일로만 가입되므로 아이디를 '아이디@id.cubetimer.app' 으로 바꿔서 씀 (메일은 안 보냄).
    // 실패하면 Error(code): bad_id, bad_pw, wrong, taken, confirm_on, disabled, rate, same_pw, network
    ID_RULE: '영문 소문자·숫자·_ 4~20자',
    normId: (id) => String(id || '').trim().toLowerCase(),
    async signInWithId(id, pw) {
      const r = await idAuth('signInWithPassword', id, pw);
      if (r.error) throw authErr(r.error);
      return r.data;
    },
    async signUpWithId(id, pw) {
      const r = await idAuth('signUp', id, pw);
      if (r.error) throw authErr(r.error);
      const u = r.data && r.data.user;
      if (u && Array.isArray(u.identities) && !u.identities.length) throw codeErr('taken');   // 메일 인증이 켜져 있으면 중복을 이렇게 알려줌
      if (!r.data.session) throw codeErr('confirm_on');
      return r.data;
    },
    async changePassword(oldPw, newPw) {
      const id = loginId(user);
      if (!db || !id) throw codeErr('wrong');
      if (String(newPw || '').length < 6) throw codeErr('bad_pw');
      const r = await idAuth('signInWithPassword', id, oldPw);        // 지금 비밀번호 확인
      if (r.error) throw authErr(r.error);
      const u = await db.auth.updateUser({ password: newPw });
      if (u.error) throw authErr(u.error);
    },
    async signOut() {
      if (!db) return;
      await db.auth.signOut({ scope: 'local' }).catch(() => {});
      saveMeta({});                               // 이 기기의 기록은 그대로 두고 연결만 끊음
      setUser(null);
    },
    sync,
    onStatus(f) { listeners.push(f); },
    client() { return user ? db : null; },
    userId() { return user ? user.id : null; },
    info() {
      const md = (user && user.user_metadata) || {}, id = loginId(user);
      return {
        available: status !== 'off', status, email: user ? (user.email || '') : '', error: errMsg, lastOk,
        loginId: id,                                // 아이디 계정이면 아이디, 구글 계정이면 ''
        label: id ? '아이디 ' + id : (user ? (user.email || '로그인됨') : ''),
        name: md.full_name || md.name || id, avatar: md.avatar_url || md.picture || '',
      };
    },
  };
})();
