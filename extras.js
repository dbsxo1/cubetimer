'use strict';
// 폰/PC 공용: PB 축하, 연습 달력·스트릭, 분할 타이머(CFOP 단계) 계산과 그리기.
// 기록: { t, p, s, d, c?: 코멘트, sp?: [크로스 끝, F2L 끝, OLL 끝] (시작부터 잰 ms) }
(function () {
  const value = (x) => (x.p === -1 ? Infinity : x.t + (x.p === 2 ? 2000 : 0));
  function avgOf(list) {
    const n = list.length, v = list.map(value).sort((a, b) => a - b);
    const cut = Math.ceil(n * 0.05), mid = v.slice(cut, n - cut);
    if (mid.includes(Infinity)) return Infinity;
    return mid.reduce((a, b) => a + b, 0) / mid.length;
  }
  function bestAvg(solves, n) {
    let best = null;
    for (let i = n; i <= solves.length; i++) { const a = avgOf(solves.slice(i - n, i)); if (best == null || a < best) best = a; }
    return best;
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- PB ----------
  // 방금 추가한 기록(마지막)으로 깬 PB 목록. 예: [{ kind: 'ao12', v: 18456 }]
  const PB_KINDS = [1, 5, 12, 50, 100];
  function newPBs(solves) {
    const prev = solves.slice(0, -1), out = [];
    for (const n of PB_KINDS) {
      if (solves.length < n) continue;
      const cur = n === 1 ? value(solves[solves.length - 1]) : avgOf(solves.slice(-n));
      if (cur === Infinity) continue;
      let before = null;
      if (n === 1) { const f = prev.map(value).filter((v) => v !== Infinity); before = f.length ? Math.min(...f) : null; }
      else before = bestAvg(prev, n);
      if (before != null && before !== Infinity && cur < before) out.push({ kind: n === 1 ? 'single' : 'ao' + n, v: cur });
    }
    return out;
  }
  // 화면 가운데 축하 + 종이 조각
  function celebrate(pbs, fmt) {
    if (!pbs.length) return;
    const top = pbs[pbs.length - 1];   // 가장 큰 평균을 크게
    const el = document.createElement('div');
    el.className = 'pb-burst';
    const colors = ['#5ee0b0', '#ffd60a', '#ff6961', '#64d2ff', '#bf5af2', '#ffb340'];
    let bits = '';
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2 + Math.random() * 0.3, r = 120 + Math.random() * 120;
      bits += `<i style="--x:${(Math.cos(a) * r).toFixed(0)}px;--y:${(Math.sin(a) * r - 60).toFixed(0)}px;--r:${(Math.random() * 720 - 360).toFixed(0)}deg;background:${colors[i % colors.length]};animation-delay:${(Math.random() * 0.08).toFixed(2)}s"></i>`;
    }
    el.innerHTML = `${bits}<div class="pb-card"><small>NEW PB</small><b>${top.kind}</b><span>${fmt(top.v)}</span>${pbs.length > 1 ? `<em>${pbs.slice(0, -1).map((p) => p.kind).join(' · ')} 도 PB!</em>` : ''}</div>`;
    document.body.appendChild(el);
    el.addEventListener('pointerdown', () => el.remove());
    setTimeout(() => el.remove(), 2600);
  }
  const pbText = (pbs) => '🎉 ' + pbs.map((p) => p.kind).join(' · ') + ' PB!';

  // ---------- 연습 달력 · 스트릭 ----------
  const dayKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  function practice(sessions) {
    const count = {};
    for (const s of sessions) for (const x of s.solves) { if (!x.d) continue; const k = dayKey(new Date(x.d)); count[k] = (count[k] || 0) + 1; }
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const back = (n) => { const d = new Date(today); d.setDate(d.getDate() - n); return d; };
    // 현재 스트릭: 오늘(없으면 어제)부터 거꾸로 이어진 날 수
    let cur = 0, i = count[dayKey(today)] ? 0 : 1;
    while (count[dayKey(back(i))]) { cur++; i++; }
    // 최장 스트릭
    const days = Object.keys(count).map((k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime(); }).sort((a, b) => a - b);
    let best = 0, run = 0, last = null;
    for (const t of days) { run = last != null && Math.round((t - last) / 86400000) === 1 ? run + 1 : 1; best = Math.max(best, run); last = t; }
    return { count, cur, best, days: days.length, today: count[dayKey(today)] || 0 };
  }
  // 최근 weeks주 잔디 (월요일 시작, 세로 7칸)
  function calendarHTML(sessions, weeks = 18) {
    const p = practice(sessions);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const dow = (today.getDay() + 6) % 7;                  // 월=0
    const start = new Date(today); start.setDate(start.getDate() - dow - (weeks - 1) * 7);
    const lv = (n) => (n === 0 ? 0 : n < 5 ? 1 : n < 12 ? 2 : n < 25 ? 3 : 4);
    let cells = '', months = '', lastM = -1;
    for (let w = 0; w < weeks; w++) {
      const first = new Date(start); first.setDate(first.getDate() + w * 7);
      months += `<span>${first.getMonth() !== lastM ? (first.getMonth() + 1) + '월' : ''}</span>`;
      lastM = first.getMonth();
      for (let d = 0; d < 7; d++) {
        const day = new Date(first); day.setDate(day.getDate() + d);
        if (day > today) { cells += '<i class="fut"></i>'; continue; }
        const n = p.count[dayKey(day)] || 0;
        cells += `<i class="l${lv(n)}${day.getTime() === today.getTime() ? ' today' : ''}" data-day="${day.getMonth() + 1}/${day.getDate()}" data-n="${n}" title="${day.getMonth() + 1}/${day.getDate()} · ${n}회"></i>`;
      }
    }
    return `<div class="cal">
      <div class="cal-top">
        <div><b>${p.cur ? '🔥 ' + p.cur : 0}</b><span>연속 연습일</span></div>
        <div><b>${p.best}</b><span>최장 연속</span></div>
        <div><b>${p.today}</b><span>오늘 솔브</span></div>
        <div><b>${p.days}</b><span>연습한 날</span></div>
      </div>
      <div class="cal-months" style="grid-template-columns:repeat(${weeks},1fr)">${months}</div>
      <div class="cal-grid" style="grid-template-columns:repeat(${weeks},1fr)">${cells}</div>
      <div class="cal-foot"><span class="cal-pick">${p.cur ? (p.today ? '오늘도 연습했어요!' : '오늘 연습하면 ' + (p.cur + 1) + '일 연속!') : '칸을 누르면 그날 솔브 수가 보여요'}</span>
        <span class="cal-legend">적음 <i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i> 많음</span></div>
    </div>`;
  }
  function bindCalendar(root) {
    root.addEventListener('click', (e) => {
      const c = e.target.closest('.cal-grid i[data-day]'); if (!c) return;
      root.querySelectorAll('.cal-grid i.sel').forEach((x) => x.classList.remove('sel'));
      c.classList.add('sel');
      const pick = root.querySelector('.cal-pick');
      if (pick) pick.textContent = `${c.dataset.day} · ${c.dataset.n}회`;
    });
  }

  // ---------- 분할 타이머 ----------
  const PHASES = ['크로스', 'F2L', 'OLL', 'PLL'];
  // 각 단계 걸린 시간 [크로스, F2L, OLL, PLL] (DNF여도 잰 시간 기준)
  function phases(x) {
    if (!Array.isArray(x.sp) || x.sp.length !== PHASES.length - 1) return null;
    const marks = [0, ...x.sp, x.t], out = [];
    for (let i = 1; i < marks.length; i++) out.push(marks[i] - marks[i - 1]);
    return out.every((v) => v >= 0) ? out : null;
  }
  function phaseLine(x, fmt) {
    const p = phases(x); if (!p) return '';
    return `<div class="splits">${p.map((v, i) => `<div><span>${PHASES[i]}</span><b>${fmt(v)}</b></div>`).join('')}</div>`;
  }
  // 최근 n개 분할 기록의 단계별 평균
  function phaseStatsHTML(solves, fmt, n = 12) {
    const list = solves.map(phases).filter(Boolean).slice(-n);
    if (!list.length) return '';
    const avg = PHASES.map((_, i) => list.reduce((a, p) => a + p[i], 0) / list.length);
    const total = avg.reduce((a, b) => a + b, 0) || 1;
    return `<div class="phase-stats">
      <div class="ps-title">단계별 평균 <small>최근 분할 기록 ${list.length}개</small></div>
      <div class="ps-bar">${avg.map((v, i) => `<i class="ph${i}" style="width:${(v / total * 100).toFixed(1)}%"></i>`).join('')}</div>
      <div class="splits">${avg.map((v, i) => `<div><span><i class="dot ph${i}"></i>${PHASES[i]}</span><b>${fmt(v)}</b><small>${Math.round(v / total * 100)}%</small></div>`).join('')}</div>
    </div>`;
  }

  // ---------- 단계 분석 (최근 분할 기록 50개, DNF 제외, 벌점 뺀 실제 시간) ----------
  const ANA_N = 50, ANA_MIN = 12, BAD = 1.10;
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const median = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const quant = (a, q) => { const s = [...a].sort((x, y) => x - y), pos = (s.length - 1) * q, lo = Math.floor(pos); return s[lo] + (s[Math.ceil(pos)] - s[lo]) * (pos - lo); };
  const sec = (ms) => (Math.abs(ms) / 1000).toFixed(2);
  const signed = (ms) => (Math.abs(ms) < 5 ? '±' : ms > 0 ? '+' : '−') + sec(ms) + '초';
  function analyze(solves) {
    const all = [];
    solves.forEach((x, i) => { if (x.p === -1) return; const p = phases(x); if (p) all.push({ i, x, p, t: sum(p) }); });
    const list = all.slice(-ANA_N);
    if (list.length < ANA_MIN) return { n: list.length };
    const K = PHASES.map((_, k) => k), tot = list.map((o) => o.t), mT = sum(tot) / tot.length;
    const varT = sum(tot.map((t) => (t - mT) ** 2));
    // 기록 차이(분산)를 단계별로 나눈 비중. 네 단계 합 = 1
    const share = K.map((k) => { const col = list.map((o) => o.p[k]), m = sum(col) / col.length; return varT ? sum(list.map((o) => (o.p[k] - m) * (o.t - mT))) / varT : 0; });
    const med = K.map((k) => median(list.map((o) => o.p[k])));
    // 평소(중앙값) → 내가 잘 될 때(상위 25%)로 줄일 수 있는 시간
    const gain = K.map((k) => Math.max(0, med[k] - quant(list.map((o) => o.p[k]), 0.25)));
    const base = sum(med);                                   // 평소 기록 = 단계별 평소 시간의 합
    const judge = (o) => { const ex = o.p.map((v, k) => v - med[k]); let c = 0; ex.forEach((v, k) => { if (v > ex[c]) c = k; }); let g = 0; ex.forEach((v, k) => { if (v < ex[g]) g = k; }); return { ...o, ex, c, g, over: o.t - base }; };
    const bad = list.filter((o) => o.t >= base * BAD).map(judge);
    const cause = K.map((k) => bad.filter((b) => b.c === k).length);
    return { n: list.length, share, med, gain, base, bad, cause, judge };
  }
  function analysisHTML(solves) {
    const a = analyze(solves);
    if (!a.share) return a.n ? `<div class="ana"><div class="ps-title">단계 분석</div><p class="ana-note">분할 기록이 ${ANA_MIN}개 이상 모이면 분석해요 (지금 ${a.n}개)</p></div>` : '';
    let top = 0; a.share.forEach((v, k) => { if (v > a.share[top]) top = k; });
    const pct = (v) => Math.round(Math.max(0, v) * 100);
    const rows = PHASES.map((name, k) => `<div class="ana-row${k === top ? ' top' : ''}"><span><i class="dot ph${k}"></i>${name}</span>
      <span class="ana-bar"><i class="ph${k}" style="width:${pct(a.share[k])}%"></i></span><b>${pct(a.share[k])}%</b><em>−${sec(a.gain[k])}초</em></div>`).join('');
    const causes = PHASES.map((name, k) => [name, a.cause[k], k]).filter((c) => c[1]).sort((x, y) => y[1] - x[1]);
    const recent = a.bad.slice(-5).reverse();
    return `<div class="ana">
      <div class="ps-title">단계 분석 <small>최근 분할 기록 ${a.n}개</small></div>
      <div class="ana-top">가장 먼저 연습할 단계 <b><i class="dot ph${top}"></i>${PHASES[top]}</b></div>
      <p class="ana-note">기록이 들쭉날쭉한 이유의 <b>${pct(a.share[top])}%</b>가 ${PHASES[top]}에서 나와요. ${PHASES[top]}을(를) 내가 잘 될 때만큼 하면 평균 약 <b>${sec(a.gain[top])}초</b> 줄어요.</p>
      <div class="ana-head"><span>단계</span><span>기록 차이 비중</span><span></span><span>줄일 여지</span></div>
      ${rows}
      <div class="ps-title ana-sub">터진 기록 <small>평소(${sec(a.base)}초)보다 10% 이상 느린 기록 ${a.bad.length}개</small></div>
      ${a.bad.length ? `<p class="ana-note">원인: ${causes.map(([n, c, k]) => `<i class="dot ph${k}"></i>${n} <b>${c}</b>`).join(' · ')}</p>
      <div class="ana-bad">${recent.map((b) => `<div><span>#${b.i + 1}</span><b>${sec(b.t)}</b><em>${signed(b.over)}</em><span><i class="dot ph${b.c}"></i>${PHASES[b.c]} ${signed(b.ex[b.c])}</span></div>`).join('')}</div>`
        : '<p class="ana-note">최근에 터진 기록이 없어요 👍</p>'}
      <p class="ana-foot">줄일 여지: 단계별 평소 시간(중앙값)과 내가 잘 될 때(상위 25%)의 차이. 내 기록끼리 비교한 경향이고, 탭 타이밍 오차가 섞여 있어요. DNF는 빼고 +2는 벌점 없이 계산해요.</p>
    </div>`;
  }
  // 기록 상세 창: 이 기록이 평소보다 어느 단계에서 빨랐고 느렸나
  function solveAnalysisHTML(solves, x) {
    const p = phases(x); if (!p) return '';
    const a = analyze(solves);
    if (!a.share) return `<p class="ana-note ana-solve-note">분할 기록이 ${ANA_MIN}개 이상 모이면 평소와 비교해 보여줘요</p>`;
    const j = a.judge({ x, p, t: sum(p) });
    const slow = j.over > 0;
    const lead = slow
      ? `평소보다 <b class="up">${signed(j.over)}</b>${j.ex[j.c] > 0 ? ` · 가장 큰 원인 <b>${PHASES[j.c]} ${signed(j.ex[j.c])}</b>` : ''}`
      : `평소보다 <b class="down">${signed(j.over)}</b>${j.ex[j.g] < 0 ? ` · 가장 잘한 단계 <b>${PHASES[j.g]} ${signed(j.ex[j.g])}</b>` : ''}`;
    return `<div class="ana-solve">${x.p === -1 ? '<small>DNF 기록 (잰 시간 기준)</small>' : ''}<div>${lead}</div>
      <div class="ana-chips">${PHASES.map((n, k) => `<span class="${Math.abs(j.ex[k]) < 5 ? '' : j.ex[k] > 0 ? 'up' : 'down'}"><i class="dot ph${k}"></i>${n} ${signed(j.ex[k])}</span>`).join('')}</div>
      <small>평소 = 최근 분할 기록 ${a.n}개의 단계별 중앙값 (합 ${sec(a.base)}초)</small></div>`;
  }

  // 솔빙 중 단계 표시: 끝난 단계는 색+시간(숨김 모드면 ✓), 지금 단계는 깜빡이는 테두리
  // marks: 끝난 시점들, total: 정지했으면 전체 시간
  function splitBar(marks, fmt, { hide = false, total = null } = {}) {
    const all = total != null ? [...marks, total] : marks;
    return PHASES.map((name, i) => {
      if (i < all.length) {
        const v = all[i] - (all[i - 1] || 0);
        return `<div class="sb done ph${i}${i === all.length - 1 && total == null ? ' pop' : ''}"><span>${name}</span><b>${hide ? '✓' : fmt(v)}</b></div>`;
      }
      return `<div class="sb${i === all.length ? ' now' : ''}"><span>${name}</span><b>${i === all.length ? '진행 중' : ''}</b></div>`;
    }).join('');
  }
  // 탭했을 때 화면 전체가 잠깐 번쩍
  function flash(i) {
    let el = document.getElementById('tapFlash');
    if (!el) { el = document.createElement('div'); el.id = 'tapFlash'; document.body.appendChild(el); }
    el.className = ''; void el.offsetWidth; el.className = 'go ph' + i;
  }

  window.CubeExtras = { analyze, analysisHTML, solveAnalysisHTML, splitBar, flash, newPBs, celebrate, pbText, practice, calendarHTML, bindCalendar, PHASES, phases, phaseLine, phaseStatsHTML, esc };
})();
