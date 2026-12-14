'use strict';
// 프로필 계산 (폰/PC 공용). 전체 세션의 기록을 날짜순으로 합쳐서 계산.
(function () {
  const value = (x) => (x.p === -1 ? Infinity : x.t + (x.p === 2 ? 2000 : 0));
  // 대회 방식 평균: 위아래 5%(최소 1개)씩 빼고 평균. 남은 것 중 DNF가 있으면 DNF.
  function avgOf(list) {
    const n = list.length, v = list.map(value).sort((a, b) => a - b);
    const cut = Math.ceil(n * 0.05), mid = v.slice(cut, n - cut);
    if (mid.includes(Infinity)) return Infinity;
    return mid.reduce((a, b) => a + b, 0) / mid.length;
  }
  const current = (s, n) => (s.length < n ? null : avgOf(s.slice(-n)));
  function best(s, n) {
    let b = null;
    for (let i = n; i <= s.length; i++) { const a = avgOf(s.slice(i - n, i)); if (b == null || a < b) b = a; }
    return b;
  }
  const GOAL = 100;

  window.CubeProfile = {
    GOAL,
    // opts.minMs: 이보다 짧은 솔브는 빼고 계산 (공개용 요약에서 잘못 찍힌 기록 거르기)
    compute(sessions, opts) {
      let all = sessions.flatMap((s) => s.solves).slice().sort((a, b) => a.d - b.d);
      if (opts && opts.minMs) all = all.filter((x) => x.t >= opts.minMs);
      const n = all.length;
      const finite = all.map(value).filter((v) => v !== Infinity);
      const out = {
        total: n,
        dnf: n - finite.length,
        mean: finite.length ? finite.reduce((a, b) => a + b, 0) / finite.length : null,
        single: finite.length ? Math.min(...finite) : null,
        ao5pb: best(all, 5), ao12pb: best(all, 12), ao100pb: best(all, GOAL),
        since: n ? all[0].d : null,
      };
      // 대표 기록: 100회 이상이면 최근 ao100, 아니면 최근 ao12
      if (n >= GOAL) {
        out.main = { kind: 'ao100', label: '최근 100회 평균 (ao100)', value: current(all, GOAL), note: '', progress: 1 };
      } else if (n >= 12) {
        out.main = { kind: 'ao12', label: '최근 12회 평균 (ao12)', value: current(all, 12), note: `ao100까지 ${n}/${GOAL}`, progress: n / GOAL };
      } else {
        out.main = { label: '평균 기록', value: null, note: `12회 이상 기록하면 ao12가 나와요 (${n}/12)`, progress: n / GOAL };
      }
      return out;
    },
  };
})();
