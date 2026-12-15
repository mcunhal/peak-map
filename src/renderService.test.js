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

describe('renderService frame jobs', () => {
  it('requestFrame posts a frame message and resolves with the result', async () => {
    const f = svc.requestFrame({ k: 1 });
    expect(w().posted[0]).toMatchObject({ type: 'frame', request: { k: 1 } });
    w().reply({ id: w().posted[0].id, type: 'done', result: 'F' });
    expect(await f).toBe('F');
  });

  it('forwards progress', () => {
    const seen = [];
    svc.requestFrame({}, (p) => seen.push(p));
    w().reply({ id: w().posted[0].id, type: 'progress', message: 'm', fraction: 0.5 });
    expect(seen).toEqual([{ message: 'm', fraction: 0.5 }]);
  });

  it('a newer frame supersedes an older one and abandons it in the worker', async () => {
    const a = settle(svc.requestFrame({ n: 1 }));
    const b = svc.requestFrame({ n: 2 });
    expect(svc.isCancellation((await a).err)).toBe(true);
    const oldId = w().posted[0].id;
    expect(w().posted[1]).toMatchObject({ type: 'abandon', kind: 'frame', id: oldId });
    expect(w().posted[2]).toMatchObject({ type: 'frame', request: { n: 2 } });
    w().reply({ id: oldId, type: 'done', result: 'stale' });
    w().reply({ id: w().posted[2].id, type: 'done', result: 'B' });
    expect(await b).toBe('B');
  });

  it('a render neither cancels nor is cancelled by a frame, and both resolve', async () => {
    const f = svc.requestFrame({ k: 1 });
    const r = svc.requestRender({ n: 1 });
    const r2 = svc.requestRender({ n: 2 });
    const fid = w().posted[0].id;
    const rid = w().posted[1].id;
    expect(w().posted.some((m) => m.type === 'abandon')).toBe(false);
    w().reply({ id: fid, type: 'done', result: 'F' });
    expect(await f).toBe('F');
    w().reply({ id: rid, type: 'done', result: 'R' });
    expect(await r).toBe('R');
    w().reply({ id: w().posted[2].id, type: 'done', result: 'R2' });
    expect(await r2).toBe('R2');

    const r3 = svc.requestRender({ n: 3 });
    const f2 = svc.requestFrame({ k: 2 });
    const f2id = w().posted.at(-1).id;
    w().reply({ id: w().posted.find((m) => m.request?.n === 3).id, type: 'done', result: 'R3' });
    w().reply({ id: f2id, type: 'done', result: 'F2' });
    expect(await r3).toBe('R3');
    expect(await f2).toBe('F2');
  });

  it('cancelPending cancels true renders but not the frame job', async () => {
    const r = settle(svc.requestRender({ n: 1 }));
    const f = svc.requestFrame({ k: 1 });
    svc.cancelPending();
    expect(svc.isCancellation((await r).err)).toBe(true);
    w().reply({ id: w().posted.find((m) => m.type === 'frame').id, type: 'done', result: 'F' });
    expect(await f).toBe('F');
  });

  it('a frame error rejects only the frame', async () => {
    const f = settle(svc.requestFrame({}));
    const r = svc.requestRender({ n: 1 });
    w().reply({ id: w().posted[0].id, type: 'error', message: 'boom' });
    expect((await f).err.message).toBe('boom');
    w().reply({ id: w().posted[1].id, type: 'done', result: 'R' });
    expect(await r).toBe('R');
  });
});

describe('renderService ground jobs', () => {
  it('requestGround posts a ground message and resolves with the heights', async () => {
    const g = svc.requestGround([{ lng: 1, lat: 2 }], 'terrarium');
    expect(w().posted[0]).toMatchObject({ type: 'ground', request: { sourceId: 'terrarium', points: [{ lng: 1, lat: 2 }] } });
    w().reply({ id: w().posted[0].id, type: 'done', result: [812.5] });
    expect(await g).toEqual([812.5]);
  });

  it('a newer ground request supersedes an older and abandons it in the worker', async () => {
    const a = settle(svc.requestGround([{ lng: 1, lat: 1 }]));
    const b = svc.requestGround([{ lng: 2, lat: 2 }]);
    expect(svc.isCancellation((await a).err)).toBe(true);
    const oldId = w().posted[0].id;
    expect(w().posted[1]).toMatchObject({ type: 'abandon', kind: 'ground', id: oldId });
    expect(w().posted[2]).toMatchObject({ type: 'ground', request: { points: [{ lng: 2, lat: 2 }] } });
    w().reply({ id: oldId, type: 'done', result: [1] });
    w().reply({ id: w().posted[2].id, type: 'done', result: [2] });
    expect(await b).toEqual([2]);
  });

  it('never cancels a render or a frame, and is not cancelled by them or by cancelPending', async () => {
    const r = svc.requestRender({ n: 1 });
    const f = svc.requestFrame({ k: 1 });
    const g = svc.requestGround([{ lng: 1, lat: 1 }]);
    expect(w().posted.some((m) => m.type === 'abandon')).toBe(false);
    const r2 = settle(svc.requestRender({ n: 2 }));
    svc.cancelPending();
    expect(svc.isCancellation((await r2).err)).toBe(true);
    const gid = w().posted.find((m) => m.type === 'ground').id;
    const fid = w().posted.find((m) => m.type === 'frame').id;
    w().reply({ id: gid, type: 'done', result: [5] });
    w().reply({ id: fid, type: 'done', result: 'F' });
    expect(await g).toEqual([5]);
    expect(await f).toBe('F');
    r.catch(() => {});
  });

  it('a ground error rejects only the ground request', async () => {
    const g = settle(svc.requestGround([]));
    const r = svc.requestRender({ n: 1 });
    w().reply({ id: w().posted[0].id, type: 'error', message: 'no tiles' });
    expect((await g).err.message).toBe('no tiles');
    w().reply({ id: w().posted[1].id, type: 'done', result: 'R' });
    expect(await r).toBe('R');
  });

  it('a render does not cancel a ground request', async () => {
    const g = svc.requestGround([{ lng: 1, lat: 1 }]);
    const r = svc.requestRender({ n: 1 });
    w().reply({ id: w().posted[1].id, type: 'done', result: 'R' });
    expect(await r).toBe('R');
    w().reply({ id: w().posted[0].id, type: 'done', result: [9] });
    expect(await g).toEqual([9]);
  });
});
