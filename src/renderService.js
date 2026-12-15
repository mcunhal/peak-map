/**
 * Promise wrapper around the rendering worker.
 *
 * One render runs at a time and at most one waits behind it. A newer request
 * replaces the waiting one (which settles as cancelled), but the running render
 * is left to finish so the preview keeps updating while someone drags a slider;
 * only a job far slower than usual is abandoned (see renderPolicy). An export
 * waits until nothing is running or queued, since it works on the last result.
 */

import { shouldAbandon } from './renderPolicy';

const CHECK_INTERVAL_MS = 500;
const HISTORY = 5;

let worker = null;
let nextId = 1;
/** id -> {resolve, reject, onProgress} for everything awaiting an answer. */
const pending = new Map();
/** The render the worker is on: {id, startedAt, abandonSent}. */
let running = null;
/** The one waiting render: {id, request}. */
let queued = null;
/** Exports waiting for the renders to drain: {id, optimize, style}. */
let exportQueue = [];
/**
 * The frame job in flight (the Frame view's terrain and draft lines): {id}.
 * Its own slot, apart from `running`/`queued`, so frame and true renders never
 * cancel each other. The worker keeps a matching separate current-job id.
 */
let frameJob = null;
/**
 * The ground job in flight (elevation at a few places): {id}. Its own slot, like
 * the frame job's, superseded by a newer call and never cancelling a render.
 */
let groundJob = null;
let recentMs = [];
let timer = null;

function cancelled(reason) {
  return Object.assign(new Error(reason), { cancelled: true });
}

function settle(id, how, value) {
  const job = pending.get(id);
  if (!job) return;
  pending.delete(id);
  job[how](value);
}

function stopTimer() {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

function checkAbandon() {
  if (!running || !queued) {
    stopTimer();
    return;
  }
  if (running.abandonSent) return;
  if (shouldAbandon(Date.now() - running.startedAt, recentMs)) {
    running.abandonSent = true;
    ensureWorker().postMessage({ type: 'abandon', id: running.id });
  }
}

function watchForOutlier() {
  if (timer === null) timer = setInterval(checkAbandon, CHECK_INTERVAL_MS);
}

/** Start whatever should go next, now that the worker may be free. */
function pump() {
  if (!running && queued) {
    const { id, request } = queued;
    queued = null;
    running = { id, startedAt: Date.now(), abandonSent: false };
    ensureWorker().postMessage({ id, request });
  }
  if (!running && !queued) {
    stopTimer();
    const waiting = exportQueue;
    exportQueue = [];
    for (const { id, optimize, style } of waiting) {
      ensureWorker().postMessage({ id, type: 'export', optimize, style });
    }
  }
}

function finishRunning(id, ok) {
  if (!running || running.id !== id) return;
  if (ok) recentMs = [...recentMs, Date.now() - running.startedAt].slice(-HISTORY);
  running = null;
  pump();
}

function ensureWorker() {
  if (worker) return worker;

  worker = new Worker(new URL('./worker/render.worker.js', import.meta.url), {
    type: 'module',
  });

  worker.onmessage = (event) => {
    const { id, type, result, message, fraction } = event.data;
    const job = pending.get(id);
    if (!job) return;

    if (type === 'progress') {
      if (job.onProgress) job.onProgress({ message, fraction });
      return;
    }

    if (frameJob && frameJob.id === id && type !== 'progress') frameJob = null;
    if (groundJob && groundJob.id === id && type !== 'progress') groundJob = null;

    if (type === 'abandoned') {
      settle(id, 'reject', cancelled('Abandoned for a newer render'));
      finishRunning(id, false);
    } else if (type === 'done') {
      settle(id, 'resolve', result);
      finishRunning(id, true);
    } else {
      settle(id, 'reject', new Error(message));
      finishRunning(id, false);
    }
  };

  worker.onerror = (event) => {
    running = null;
    queued = null;
    frameJob = null;
    groundJob = null;
    exportQueue = [];
    stopTimer();
    for (const [id, job] of pending) {
      pending.delete(id);
      job.reject(new Error(event.message || 'Rendering worker failed'));
    }
  };

  return worker;
}

/**
 * Abandon any true render running, queued or waiting, and waiting exports. A
 * frame job is left alone: it is not a render, and its caller (the Frame view)
 * supersedes it with `requestFrame` itself.
 */
export function cancelPending(reason = 'Superseded by a newer render') {
  if (running) {
    // Tell the worker to stop spending time on it; its reply is then unknown and ignored.
    ensureWorker().postMessage({ type: 'abandon', id: running.id });
  }
  running = null;
  queued = null;
  exportQueue = [];
  stopTimer();
  for (const [id, job] of pending) {
    if (frameJob && id === frameJob.id) continue;
    if (groundJob && id === groundJob.id) continue;
    pending.delete(id);
    job.reject(cancelled(reason));
  }
}

/**
 * @param {object} request - see the worker for the accepted shape
 * @param {Function} [onProgress]
 * @returns {Promise<object>}
 */
export function requestRender(request, onProgress) {
  if (queued) {
    settle(queued.id, 'reject', cancelled('Superseded by a newer render'));
    queued = null;
  }

  const id = nextId++;
  const promise = new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
  });
  queued = { id, request };

  pump();
  if (running && queued) watchForOutlier();
  return promise;
}

/**
 * Build the Frame view's terrain and draft lines. One frame job at a time: a
 * newer call supersedes the older (which settles as cancelled and is told to
 * stop in the worker). It never touches a true render, and none touches it.
 *
 * @param {object} request - `{ sourceId, camera, area, layers, sheetOptions,
 *   mmPerSample, drawableHeightMm }`. `area` is a `frameArea()` result;
 *   `mmPerSample` is paper millimetres per near-field sample, that is
 *   (near metres per sample) * drawable.width / camera.frameWidth.
 * @param {Function} [onProgress]
 * @returns {Promise<object>} see `src/frame/frameJob.js`
 */
export function requestFrame(request, onProgress) {
  if (frameJob) {
    const old = frameJob;
    frameJob = null;
    ensureWorker().postMessage({ type: 'abandon', kind: 'frame', id: old.id });
    settle(old.id, 'reject', cancelled('Superseded by a newer frame'));
  }
  const id = nextId++;
  const promise = new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
  });
  frameJob = { id };
  ensureWorker().postMessage({ id, type: 'frame', request });
  return promise;
}

/**
 * The ground's elevation at some places, in metres (null where there is no
 * data), in the worker that holds the tile cache. One at a time: a newer call
 * supersedes the older (which settles as cancelled). It never touches a render
 * or a frame job, and `cancelPending` leaves it alone.
 *
 * @param {Array<{lng:number,lat:number}>} points
 * @param {string} [sourceId]
 * @returns {Promise<Array<number|null>>}
 */
export function requestGround(points, sourceId = 'terrarium') {
  if (groundJob) {
    const old = groundJob;
    groundJob = null;
    ensureWorker().postMessage({ type: 'abandon', kind: 'ground', id: old.id });
    settle(old.id, 'reject', cancelled('Superseded by a newer ground request'));
  }
  const id = nextId++;
  const promise = new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress: null });
  });
  groundJob = { id };
  ensureWorker().postMessage({ id, type: 'ground', request: { sourceId, points } });
  return promise;
}

/**
 * Optimise the last render and write its SVG, in the worker that holds it.
 *
 * Kept apart from `requestRender` because it must not cancel a render, and a
 * render should not be needed to change an optimiser setting. It does wait for
 * the running and queued renders, so it exports the newest result.
 *
 * @param {object} optimize - the optimiser settings, as the render request carries them
 * @param {object} [style] - export styling, passed through to the worker
 * @returns {Promise<{svg: string, metrics: object, penPlan: object, vpype: string}>}
 */
export function requestExport(optimize, style) {
  const id = nextId++;
  const promise = new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress: null });
  });
  exportQueue.push({ id, optimize, style });
  pump();
  return promise;
}

/** Was this rejection just an older render being replaced? */
export function isCancellation(error) {
  return !!(error && error.cancelled);
}
