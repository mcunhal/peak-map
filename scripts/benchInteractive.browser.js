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

  // The first layer with a contour interval: the sheet's technique settings live in its options.
  const contoursLayer = () => s.layers.find((l) => 'interval' in l.options);

  let timeouts = 0;
  // Newest landing time. The log is capped at 200, so length stops changing when
  // full; finishedAt keeps moving.
  const newest = () => (s.renderLog.length ? s.renderLog[s.renderLog.length - 1].finishedAt : -1);

  // Resolves with the finishedAt of the next landing after `since`, or null on timeout.
  async function nextLanding(since, timeoutMs = 60000) {
    const t0 = performance.now();
    while (performance.now() - t0 < timeoutMs) {
      if (newest() > since) return newest();
      await sleep(10);
    }
    timeouts++;
    return null;
  }

  // Waits for at least one landing after `changedAt`, then for the log to be
  // quiet for 800 ms, so a slow render cannot pass as settled.
  async function settle(changedAt = performance.now(), timeoutMs = 60000, wantFull = false) {
    const t0 = performance.now();
    let last = null;
    let quietSince = performance.now();
    while (performance.now() - t0 < timeoutMs) {
      const n = newest();
      const tail = s.renderLog[s.renderLog.length - 1];
      if (n !== last) { last = n; quietSince = performance.now(); }
      if (n > changedAt && (!wantFull || (tail && !tail.draft)) && performance.now() - quietSince >= 800) return true;
      await sleep(20);
    }
    timeouts++;
    return false;
  }

  const results = [];
  // Nothing has changed yet: just let the log go quiet.
  await sleep(1500);

  // contour-drag
  {
    const original = contoursLayer().options.interval;
    const before = newest();
    // A real slider drag: pointerdown on a range input marks the drag (the panel
    // must be open); pointerup on window ends it.
    const grip = document.querySelector('input[type=range]');
    if (grip) grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    const start = performance.now();
    for (let v = 10; v <= 40; v++) {
      contoursLayer().options.interval = v;
      await sleep(50);
    }
    const dragEnd = performance.now();
    const releasedAt = performance.now();
    window.dispatchEvent(new PointerEvent('pointerup'));
    // Wait for the post-release full render, not just any draft still landing.
    await settle(releasedAt, 60000, true);
    const entries = s.renderLog.filter((e) => e.finishedAt > before && e.finishedAt >= start);
    const stamps = entries.map((e) => e.finishedAt);
    const during = entries.filter((e) => e.finishedAt <= dragEnd);
    const points = [start, ...stamps];
    let maxGap = 0;
    for (let i = 1; i < points.length; i++) maxGap = Math.max(maxGap, points[i] - points[i - 1]);
    // The gap from the last landing during the drag (or its start) to the drag end counts too.
    const lastDuring = during.length ? during[during.length - 1].finishedAt : start;
    maxGap = Math.max(maxGap, dragEnd - lastDuring);
    results.push({
      case: 'contour-drag',
      sliderFound: !!grip,
      samples: entries.length,
      landedDuringDrag: during.length,
      draftsDuringDrag: during.filter((e) => e.draft).length,
      fullDuringDrag: during.filter((e) => !e.draft).length,
      finalDraft: entries.length ? entries[entries.length - 1].draft : null,
      medianMs: round(median(points.slice(1).map((t, i) => t - points[i]))),
      maxGapMs: round(maxGap),
    });
    contoursLayer().options.interval = original;
    await settle();
  }

  async function timed(change, n) {
    const times = [];
    for (let i = 0; i < n; i++) {
      const since = newest();
      const t0 = performance.now();
      change(i);
      const t1 = await nextLanding(since);
      if (t1 != null) times.push(t1 - t0);
      await settle(t0);
    }
    return times;
  }

  // pen-colour
  {
    const pen = Object.values(contoursLayer().pens)[0];
    const original = pen.color;
    const colours = ['#cc0000', '#0044cc', '#008800', '#aa00aa', '#ff8800'];
    const times = await timed((i) => { pen.color = colours[i]; }, 5);
    results.push({
      case: 'pen-colour',
      samples: times.length,
      medianMs: round(median(times)),
      maxGapMs: round(Math.max(0, ...times)),
      timeouts,
    });
    pen.color = original;
    await settle();
  }

  // layer-toggle
  {
    const original = [...s.layers];
    const extra = {
      id: 'Lbench', technique: 'hachures', name: 'bench', enabled: true, mask: null,
      options: { separation: 4, minStroke: 0.8, maxStroke: 3.5, gap: 1.2 },
      pens: { hachures: { color: '#161616', width: 0.25 } },
    };
    const times = [];
    for (let i = 0; i < 5; i++) {
      times.push(...(await timed(() => { s.layers = [...original, extra]; }, 1)));
      times.push(...(await timed(() => { s.layers = [...original]; }, 1)));
    }
    results.push({
      case: 'layer-toggle',
      samples: times.length,
      medianMs: round(median(times)),
      maxGapMs: round(Math.max(0, ...times)),
      timeouts,
    });
    s.layers = original;
    await settle();
  }

  results.forEach((r) => { if (r.timeouts === undefined) r.timeouts = timeouts; });
  console.table(results);
  return results;
}
window.benchInteractive = benchInteractive;
