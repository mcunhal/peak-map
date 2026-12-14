/**
 * What makes the Frame view ask the worker for a new `frame` job, as pure
 * functions: the geometry key and the decision.
 *
 * A frame job is the slow part (fields, line work). The camera, the pens, the
 * layer names and the light of unlit layers must never cause one.
 */
import { getAlgorithm } from '../core/algorithms';
import { contains } from './frameArea';

/** Whether a technique reads the light in its own line work (its defaults carry `azimuth`). */
export function readsLight(technique) {
  try {
    return 'azimuth' in (getAlgorithm(technique).defaults || {});
  } catch {
    return true; // unknown technique: assume it does, so a stale frame is never kept
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) if (value[k] !== undefined) out[k] = canonical(value[k]);
    return out;
  }
  return value;
}

/**
 * The key of everything that decides the frame job's lines: source, layers
 * (technique, options, mask, order; NOT pens or names) and sheet options.
 * The light's azimuth is dropped from layers that do not read it, and from the
 * sheet options when no enabled layer does, so turning the camera with "sun
 * follows view" on re-runs nothing unless a lit technique (tanaka, banded
 * hachures, hillshade hatching) is drawn. The terrain shading takes the light
 * as a shader uniform.
 *
 * @param {{sourceId, layers: Array, sheetOptions: object}} request
 */
export function frameGeometryKey({ sourceId, layers, sheetOptions }) {
  const list = (layers || []).map(({ pens: _pens, name: _name, ...layer }) => {
    if (readsLight(layer.technique) || !layer.options || !('azimuth' in layer.options)) return layer;
    const { azimuth: _azimuth, ...options } = layer.options;
    return { ...layer, options };
  });
  const anyLit = list.some((layer) => readsLight(layer.technique));
  const sheet = { ...(sheetOptions || {}) };
  if (!anyLit) delete sheet.azimuth;
  return JSON.stringify(canonical({ sourceId, layers: list, sheetOptions: sheet }));
}

/**
 * Does this change need a new frame job? Yes with no area yet, with a new
 * geometry key, or when the sheet's footprint has left the area held.
 */
export function needsFrameJob(prevKey, nextKey, area, footprint) {
  if (!area) return true;
  if (prevKey !== nextKey) return true;
  return !contains(area, footprint);
}
