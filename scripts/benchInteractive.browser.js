// Interactive-latency benchmark. Not a module: paste or evaluate it in the dev
// page (window.appState exists in dev builds), then run `await benchInteractive()`.
// Frame the sheet, select the contours algorithm and let one render finish first.
//
// Waits poll appState.renderLog with setTimeout, never rAF: the automation tab
// is document.hidden and a long rAF await hangs (AGENTS.md, "Driving the app in
// a browser").
async function benchInteractive() {
  const s = window.appState;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const median = (a) => {
    if (!a.length) return null;
    const b = [...a].sort((x, y) => x - y);
    const m = b.length >> 1;
    return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
  };
  const round = (n) => (n == null ? null : Math.round(n));

  // Resolves with the performance.now() of the next landing, or null on timeout.
  async function nextLanding(fromLength, timeoutMs = 60000) {
    const t0 = performance.now();
    while (performance.now() - t0 < timeoutMs) {
      if (s.renderLog.length > fromLength) return s.renderLog[s.renderLog.length - 1].finishedAt;
      await sleep(10);
    }
    return null;
  }
  // The log is capped, so track landings by the newest finishedAt as well.
  const landings = () => s.renderLog.map((e) => e.finishedAt);

  async function settle() {
    // Let any pending render finish and the debounce drain.
    await sleep(600);
    let n;
    do {
      n = s.renderLog.length;
      await sleep(800);
    } while (s.renderLog.length !== n);
  }

  const results = [];
  await settle();

  // contour-drag
  {
    const original = s.contourInterval;
    const seen = new Set(landings());
    const start = performance.now();
    for (let v = 10; v <= 40; v++) {
      s.contourInterval = v;
      await sleep(50);
    }
    const dragEnd = performance.now();
    // Let the last render land, then count landings that happened since start.
    await settle();
    const stamps = s.renderLog
      .map((e) => e.finishedAt)
      .filter((t) => !seen.has(t) && t >= start);
    const during = stamps.filter((t) => t <= dragEnd);
    const points = [start, ...stamps];
    let maxGap = 0;
    for (let i = 1; i < points.length; i++) maxGap = Math.max(maxGap, points[i] - points[i - 1]);
    // Gap between the last landing during the drag and the end of the drag also counts.
    results.push({
      case: 'contour-drag',
      samples: stamps.length,
      landedDuringDrag: during.length,
      medianMs: round(median(points.slice(1).map((t, i) => t - points[i]))),
      maxGapMs: round(maxGap),
    });
    s.contourInterval = original;
    await settle();
  }

  async function timed(change, n) {
    const times = [];
    for (let i = 0; i < n; i++) {
      const len = s.renderLog.length;
      const t0 = performance.now();
      change(i);
      const t1 = await nextLanding(len);
      if (t1 != null) times.push(t1 - t0);
      await settle();
    }
    return times;
  }

  // pen-colour
  {
    const pen = s.algorithmPens.contours;
    const original = pen.color;
    const colours = ['#cc0000', '#0044cc', '#008800', '#aa00aa', '#ff8800'];
    const times = await timed((i) => { pen.color = colours[i]; }, 5);
    results.push({
      case: 'pen-colour',
      samples: times.length,
      medianMs: round(median(times)),
      maxGapMs: round(Math.max(0, ...times)),
    });
    pen.color = original;
    await settle();
  }

  // layer-toggle
  {
    const original = [...s.selectedAlgorithms];
    const times = [];
    for (let i = 0; i < 5; i++) {
      times.push(...(await timed(() => { s.selectedAlgorithms = [...original, 'hachures']; }, 1)));
      times.push(...(await timed(() => { s.selectedAlgorithms = [...original]; }, 1)));
    }
    results.push({
      case: 'layer-toggle',
      samples: times.length,
      medianMs: round(median(times)),
      maxGapMs: round(Math.max(0, ...times)),
    });
    s.selectedAlgorithms = original;
    await settle();
  }

  console.table(results);
  return results;
}
window.benchInteractive = benchInteractive;
