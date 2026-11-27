import { describe, it, expect } from 'vitest';
import { buildTestSheet, fitMachine, blockCost } from './calibration';
import { writeSvg } from './svgWriter';

describe('the pen and paper test sheet', () => {
  const sheet = buildTestSheet();

  it('fits inside the margins of an A4', () => {
    const { drawable, widthMm, heightMm } = sheet.page;
    expect([widthMm, heightMm]).toEqual([210, 297]);
    for (const layer of sheet.layers) {
      for (const line of layer.polylines) {
        for (let i = 0; i < line.length; i += 2) {
          expect(line[i]).toBeGreaterThanOrEqual(drawable.x - 0.5);
          expect(line[i]).toBeLessThanOrEqual(drawable.x + drawable.width + 0.5);
          expect(line[i + 1]).toBeGreaterThanOrEqual(drawable.y - 0.5);
          expect(line[i + 1]).toBeLessThanOrEqual(drawable.y + drawable.height + 0.5);
        }
      }
    }
  });

  it('puts each timing block on its own layer, so it can be plotted and timed alone', () => {
    expect(sheet.layers.map((l) => l.id)).toEqual(['test', 'timing-1', 'timing-2', 'timing-3']);
  });

  it('makes each timing block dominated by a different cost', () => {
    const [t1, t2, t3] = sheet.blocks;
    // At ordinary machine speeds, the share of each block's time each cost takes.
    const share = (b) => {
      const parts = [b.penDownMm / 60, b.penUpMm / 150, b.cycles * 0.2];
      const sum = parts.reduce((a, c) => a + c, 0);
      return parts.map((p) => p / sum);
    };
    expect(share(t1)[0]).toBeGreaterThan(0.9);
    expect(share(t2)[1]).toBeGreaterThan(0.5);
    expect(share(t3)[2]).toBeGreaterThan(0.6);
  });

  it('writes a valid plot SVG', () => {
    const svg = writeSvg({ page: sheet.page, layers: sheet.layers, title: 'test' });
    expect(svg).toContain('width="210mm"');
    expect(svg).not.toContain('stroke-dasharray');
  });
});

describe('fitting the machine', () => {
  const { blocks } = buildTestSheet();
  const timeFor = ({ drawSpeed, travelSpeed, penLiftTime }) =>
    blocks.map((b) => b.penDownMm / drawSpeed + b.penUpMm / travelSpeed + b.cycles * penLiftTime);

  it('recovers the timings a machine was plotted at', () => {
    const truth = { drawSpeed: 42, travelSpeed: 180, penLiftTime: 0.35 };
    const fit = fitMachine(blocks, timeFor(truth));
    expect(fit.drawSpeed).toBeCloseTo(42, 6);
    expect(fit.travelSpeed).toBeCloseTo(180, 6);
    expect(fit.penLiftTime).toBeCloseTo(0.35, 6);
  });

  it('tolerates a stopwatch, a second out on each block', () => {
    const truth = { drawSpeed: 50, travelSpeed: 120, penLiftTime: 0.25 };
    const times = timeFor(truth).map((t, i) => t + [1, -1, 1][i]);
    const fit = fitMachine(blocks, times);
    expect(fit.drawSpeed).toBeGreaterThan(40);
    expect(fit.drawSpeed).toBeLessThan(60);
    expect(fit.penLiftTime).toBeGreaterThan(0.2);
    expect(fit.penLiftTime).toBeLessThan(0.3);
  });

  it('refuses times that do not fit rather than reporting nonsense', () => {
    // Two hundred lifts in half a second cannot be.
    expect(fitMachine(blocks, [60, 60, 0.5]).error).toBeTruthy();
    expect(fitMachine(blocks, [10, 0, 3]).error).toBeTruthy();
  });

  it('measures a block from its first touch to its last lift', () => {
    const cost = blockCost([[0, 0, 10, 0], [10, 5, 20, 5]]);
    expect(cost).toEqual({ penDownMm: 20, penUpMm: 5, cycles: 1 });
  });
});
