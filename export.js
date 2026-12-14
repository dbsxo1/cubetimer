// 세션 기록을 텍스트(.txt)로 추출. 폰/PC 공용.
// 기록: { t: ms, p: 0 | 2 | -1(DNF), s, d, c?: 코멘트 }
(function () {
  const value = (x) => (x.p === -1 ? Infinity : x.t + (x.p === 2 ? 2000 : 0));
  // 0.001초 단위 (내림, 앱과 같은 방식)
  function fmt(ms) {
    if (ms == null) return '-';
    if (ms === Infinity) return 'DNF';
    const v = Math.floor(ms);
    const m = Math.floor(v / 60000);
    const s = ((v % 60000) / 1000).toFixed(3);
    return m > 0 ? `${m}:${s.padStart(6, '0')}` : s;
  }
  // 앱과 같은 대회 방식: 위아래 5%(최소 1개)씩 빼고 평균
  function avgOf(list) {
    const n = list.length, v = list.map(value).sort((a, b) => a - b);
    const cut = Math.ceil(n * 0.05), mid = v.slice(cut, n - cut);
    if (mid.includes(Infinity)) return Infinity;
    return mid.reduce((a, b) => a + b, 0) / mid.length;
  }
  const pad2 = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const ymdhm = (d) => `${ymd(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

  function text(ses, now = new Date()) {
    const solves = ses.solves || [];
    const fin = solves.map(value).filter((v) => v !== Infinity);
    const pb = fin.length ? Math.min(...fin) : null;
    const pw = fin.length ? Math.max(...fin) : null;
    const cur = (n) => (solves.length < n ? null : avgOf(solves.slice(-n)));
    const mean = fin.length ? fin.reduce((a, b) => a + b, 0) / fin.length : null;
    const out = [
      `== 큐브 기록 [${ses.name}] ==`,
      ymdhm(now),
      '',
      `PB (best)   : ${fmt(pb)}`,
      `PW (worst)  : ${fmt(pw)}`,
      ...[5, 12, 25, 50, 100].map((n) => `${('ao' + n).padEnd(12)}: ${fmt(cur(n))}`),
      `전체 평균   : ${fmt(mean)}`,
      `총 횟수     : ${solves.length}`,
      '',
      '── 기록 목록 ──',
    ];
    let pbDone = false, pwDone = false;
    solves.forEach((x, i) => {
      const v = value(x);
      let line = `${String(i + 1).padStart(3)}  ${x.p === -1 ? `DNF (${fmt(x.t)})` : fmt(v)}`;
      if (x.p === 2) line += ' (+2)';
      if (!pbDone && v === pb) { line += ' ★PB'; pbDone = true; }
      else if (!pwDone && v === pw && fin.length > 1) { line += ' ✕PW'; pwDone = true; }
      if (Array.isArray(x.sp) && x.sp.length === 3) {   // 분할 타이머: [크로스 / F2L / OLL / PLL]
        const m = [0, ...x.sp, x.t]; line += ` [${m.slice(1).map((v, j) => fmt(v - m[j])).join(' / ')}]`;
      }
      if (x.c) line += `  // ${String(x.c).replace(/\s*\n\s*/g, ' ')}`;
      out.push(line);
    });
    return out.join('\n');
  }

  function download(ses) {
    const blob = new Blob([text(ses)], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${ymd(new Date())}.txt`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  window.CubeExport = { text, download };
})();
