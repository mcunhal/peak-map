import { describe, it, expect } from 'vitest';
import { viewProjection, addCompassToLayers, compassRose } from './compass';
import { createPage } from './page';
import { pointInPolygon } from './clip';

/** Where the rose's north, (0, -1) in its own frame, lands relative to its centre. */
function north(heading, lookDown) {
  const [x, y] = viewProjection(heading, lookDown)(100, 100, 10)(0, -1);
  return [x - 100, y - 100];
}

describe('the compass in a tilted view', () => {
  it('points up looking north, left looking east, down looking south, right looking west', () => {
    expect(north(0, 90)[1]).toBeCloseTo(-10);
    expect(north(90, 90)[0]).toBeCloseTo(-10);
    expect(north(180, 90)[1]).toBeCloseTo(10);
    expect(north(270, 90)[0]).toBeCloseTo(10);
  });

  it('is flattened away from the viewer as the camera tilts', () => {
    expect(north(0, 45)[1]).toBeCloseTo(-10 * Math.SQRT1_2);
    // Across the view nothing is foreshortened.
    expect(north(90, 45)[0]).toBeCloseTo(-10);
  });

  it('stays readable looking nearly level', () => {
    expect(north(0, 2)[1]).toBeCloseTo(-3.5);
  });

  const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });
  const stripes = Array.from({ length: 40 }, (_, i) => [10, 15 + i * 4.6, 287, 15 + i * 4.6]);
  const layers = [{ id: 'ridgeline', penColor: '#000', penWidth: 0.3, polylines: stripes }];
  const compass = { show: true, radius: 12, corner: 'bottom-right', color: '#123456', width: 0.4 };

  it('adds its own layer and clears the paper under it', () => {
    const out = addCompassToLayers(layers, page, compass, viewProjection(30, 40));
    expect(out.map((l) => l.id)).toEqual(['ridgeline', 'compass']);
    expect(out[1]).toMatchObject({ penColor: '#123456', penWidth: 0.4 });
    // The middle of the rose has no map line through it.
    const xs = out[1].polylines.flatMap((p) => p.filter((_, i) => i % 2 === 0));
    const ys = out[1].polylines.flatMap((p) => p.filter((_, i) => i % 2 === 1));
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const box = [cx - 2, cy - 1, cx + 2, cy - 1, cx + 2, cy + 1, cx - 2, cy + 1];
    for (const line of out[0].polylines) {
      for (let t = 0; t <= 1; t += 0.001) {
        const x = line[0] + (line[line.length - 2] - line[0]) * t;
        expect(pointInPolygon(box, x, line[1])).toBe(false);
      }
    }
  });

  it('changes nothing when switched off', () => {
    expect(addCompassToLayers(layers, page, { ...compass, show: false })).toBe(layers);
    expect(addCompassToLayers(layers, page, null)).toBe(layers);
  });

  it('draws flat on the paper when given no projection', () => {
    const out = addCompassToLayers([], page, compass);
    expect(out[0].polylines.length).toBe(compassRose({ cx: 0, cy: 0, radius: 12 }).length);
  });
});
