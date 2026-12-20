import { describe, it, expect } from 'vitest';
import jsQR from 'jsqr';
import { qrFor, QR_MAX_VERSION } from '../shareLink/qrCode';
import { addQrToLayers, placeQr, qrStrokes, QUIET_MODULES, isDark } from './qr';
import { createPage } from './page';

const URL = 'https://maps.ai-forged.uk/#map=11.3/40.3217/-7.6136/12.5/40&v=1&b=ca66bea&s=' + 'q1W2e3R4t5Y6u7I8o9P0'.repeat(9);

/** Ink the strokes into a white bitmap, `ppm` pixels a millimetre, as a round pen of `width` mm. */
function rasterise(polylines, width, box, ppm) {
  const w = Math.ceil(box.width * ppm);
  const h = Math.ceil(box.height * ppm);
  const ink = new Uint8Array(w * h);
  const r = (width / 2) * ppm;
  const dab = (cx, cy) => {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); ++y) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); ++x) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) ink[y * w + x] = 1;
      }
    }
  };
  for (const line of polylines) {
    for (let i = 0; i + 3 < line.length; i += 2) {
      const ax = (line[i] - box.x) * ppm, ay = (line[i + 1] - box.y) * ppm;
      const bx = (line[i + 2] - box.x) * ppm, by = (line[i + 3] - box.y) * ppm;
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(0.5, r / 2)));
      for (let s = 0; s <= steps; ++s) dab(ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps);
    }
  }
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; ++i) {
    const v = ink[i] ? 0 : 255;
    rgba.set([v, v, v, 255], i * 4);
  }
  return { rgba, w, h, ink };
}

const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
const qrOf = (url, over = {}) => {
  const code = qrFor(url);
  return { show: true, matrix: { size: code.size, bits: code.bits }, corner: 'bottom-left', size: 30, color: '#161616', width: 0.4, caption: false, gap: 1, ...over };
};

describe('the link as a QR matrix', () => {
  it('picks the smallest version, at error correction M', () => {
    const code = qrFor(URL);
    expect(code.tooBig).toBe(false);
    expect(code.size).toBe(17 + 4 * code.version);
    expect(code.bits).toHaveLength(code.size * code.size);
  });
  it('makes no code above the largest version it draws', () => {
    const code = qrFor(URL + 'x'.repeat(600));
    expect(code.tooBig).toBe(true);
    expect(code.version).toBeGreaterThan(QR_MAX_VERSION);
    expect(code.bits).toBeNull();
  });
});

describe('the QR code on the sheet', () => {
  for (const [label, size, width] of [['30 mm, 0.4 mm pen', 30, 0.4], ['20 mm, 0.3 mm pen', 20, 0.3], ['60 mm, 0.8 mm pen', 60, 0.8]]) {
    it(`scans back to the link (${label})`, () => {
      const qr = qrOf(URL, { size, width });
      const [layer] = addQrToLayers([], page, qr).filter((l) => l.id === 'qr');
      const placed = placeQr(page, { size, corner: 'bottom-left', modules: qr.matrix.size });
      const { rgba, w, h } = rasterise(layer.polylines, width, placed.box, 12);
      const read = jsQR(rgba, w, h);
      expect(read && read.data).toBe(URL);
    });
  }

  it('keeps the ink inside the dark modules', () => {
    const qr = qrOf(URL);
    const placed = placeQr(page, { size: 30, corner: 'top-right', modules: qr.matrix.size });
    const origin = { x: placed.x + QUIET_MODULES * placed.module, y: placed.y + QUIET_MODULES * placed.module };
    const lines = qrStrokes(qr.matrix, { ...origin, module: placed.module, penWidth: 0.4 });
    for (const line of lines) {
      for (let i = 0; i < line.length; i += 2) {
        const col = Math.floor((line[i] - origin.x) / placed.module + 1e-6 * Math.sign(0.5 - ((line[i] - origin.x) / placed.module) % 1));
        const row = Math.floor((line[i + 1] - origin.y) / placed.module);
        expect(isDark(qr.matrix, row, Math.min(col, qr.matrix.size - 1))).toBe(true);
      }
    }
  });

  it('sits square in its corner, whatever the view, and clears the paper under it', () => {
    const qr = qrOf(URL, { corner: 'top-right', gap: 2 });
    const terrain = { id: 'terrain', polylines: [[page.drawable.x, page.drawable.y + 5, page.drawable.x + page.drawable.width, page.drawable.y + 5]] };
    const layers = addQrToLayers([terrain], page, qr);
    const placed = placeQr(page, { size: 30, corner: 'top-right', modules: qr.matrix.size });
    expect(placed.x + placed.side).toBeCloseTo(page.drawable.x + page.drawable.width);
    expect(placed.y).toBeCloseTo(page.drawable.y);
    const cut = layers.find((l) => l.id === 'terrain').polylines;
    const maxX = Math.max(...cut.flatMap((l) => l.filter((_, i) => i % 2 === 0)));
    expect(maxX).toBeCloseTo(placed.x - 2, 3);
  });

  it('is its own layer that is never merged or dropped as short', () => {
    const layer = addQrToLayers([], page, qrOf(URL)).find((l) => l.id === 'qr');
    expect(layer).toMatchObject({ dots: true, noMerge: true, penWidth: 0.4, penColor: '#161616' });
  });

  it('adds a caption under the code, inside its cut-out', () => {
    const plain = addQrToLayers([], page, qrOf(URL)).find((l) => l.id === 'qr');
    const captioned = addQrToLayers([], page, qrOf(URL, { caption: true })).find((l) => l.id === 'qr');
    const placed = placeQr(page, { size: 30, corner: 'bottom-left', modules: 61, caption: true });
    const words = captioned.polylines.slice(plain.polylines.length);
    expect(words.length).toBeGreaterThan(5);
    for (const line of words) {
      for (let i = 0; i < line.length; i += 2) {
        expect(line[i]).toBeGreaterThanOrEqual(placed.box.x);
        expect(line[i]).toBeLessThanOrEqual(placed.box.x + placed.box.width);
        expect(line[i + 1]).toBeLessThanOrEqual(placed.box.y + placed.box.height + 1e-6);
      }
    }
    expect(placed.box.y + placed.box.height).toBeCloseTo(page.drawable.y + page.drawable.height);
  });

  it('draws nothing when off or when the link was too long', () => {
    expect(addQrToLayers([], page, { ...qrOf(URL), show: false })).toEqual([]);
    expect(addQrToLayers([], page, { ...qrOf(URL), matrix: null })).toEqual([]);
  });
});
