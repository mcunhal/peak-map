import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

class FakeWorker {
  constructor() {
    this.posted = [];
    FakeWorker.last = this;
  }
  postMessage(m) {
    this.posted.push(m);
  }
  reply(m) {
    this.onmessage({ data: m });
  }
}

let svc;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  vi.resetModules();
  svc = await import('./renderService');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = (p) => p.then((v) => ({ ok: v }), (e) => ({ err: e }));
const w = () => FakeWorker.last;

describe('renderService queue', () => {
  it('does not post a second render while one runs', async () => {
    const a = svc.requestRender({ n: 1 });
    const b = svc.requestRender({ n: 2 });
    expect(w().posted).toHaveLength(1);
    const id = w().posted[0].id;
    w().reply({ id, type: 'done', result: 'A' });
    expect(await a).toBe('A');
    expect(w().posted).toHaveLength(2);
    w().reply({ id: w().posted[1].id, type: 'done', result: 'B' });
    expect(await b).toBe('B');
  });

  it('replaces the queued request', async () => {
    const a = svc.requestRender({ n: 1 });
    const b = settle(svc.requestRender({ n: 2 }));
    const c = svc.requestRender({ n: 3 });
    expect((await b).err && svc.isCancellation((await b).err)).toBe(true);
    w().reply({ id: w().posted[0].id, type: 'done', result: 'A' });
    expect(await a).toBe('A');
    expect(w().posted).toHaveLength(2);
    expect(w().posted[1].request).toEqual({ n: 3 });
    w().reply({ id: w().posted[1].id, type: 'done', result: 'C' });
    expect(await c).toBe('C');
  });

  it('export waits for the queue', async () => {
    const a = svc.requestRender({ n: 1 });
    const b = svc.requestRender({ n: 2 });
    const e = svc.requestExport({ o: 1 }, { s: 1 });
    expect(w().posted).toHaveLength(1);
    w().reply({ id: w().posted[0].id, type: 'done', result: 'A' });
    await a;
    expect(w().posted).toHaveLength(2);
    expect(w().posted[1].request).toEqual({ n: 2 });
    w().reply({ id: w().posted[1].id, type: 'done', result: 'B' });
    await b;
    expect(w().posted).toHaveLength(3);
    expect(w().posted[2]).toMatchObject({ type: 'export', optimize: { o: 1 }, style: { s: 1 } });
    w().reply({ id: w().posted[2].id, type: 'done', result: 'E' });
    expect(await e).toBe('E');
  });

  it('export with only optimize still works', async () => {
    const e = svc.requestExport({ o: 1 });
    expect(w().posted[0]).toMatchObject({ type: 'export', optimize: { o: 1 } });
    w().reply({ id: w().posted[0].id, type: 'done', result: 'E' });
    expect(await e).toBe('E');
  });

  it('abandoned settles as cancelled and the queued one is posted', async () => {
    const a = settle(svc.requestRender({ n: 1 }));
    const b = svc.requestRender({ n: 2 });
    w().reply({ id: w().posted[0].id, type: 'abandoned' });
    const r = await a;
    expect(svc.isCancellation(r.err)).toBe(true);
    expect(w().posted).toHaveLength(2);
    w().reply({ id: w().posted[1].id, type: 'done', result: 'B' });
    expect(await b).toBe('B');
  });

  it('asks the worker to abandon an outlier once, after the floor', async () => {
    svc.requestRender({ n: 1 });
    svc.requestRender({ n: 2 });
    vi.advanceTimersByTime(1500);
    expect(w().posted.filter((m) => m.type === 'abandon')).toHaveLength(0);
    vi.advanceTimersByTime(2000);
    const abandons = w().posted.filter((m) => m.type === 'abandon');
    expect(abandons).toHaveLength(1);
    expect(abandons[0].id).toBe(w().posted[0].id);
  });
});
