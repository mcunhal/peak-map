import { describe, it, expect } from 'vitest';
import { createPage } from './page';
import { writeSvg } from './svgWriter';

const page = createPage({ paper: 'A4', orientation: 'landscape', margin: 10 });

const layer = (over = {}) => ({
  id: 'terrain',
  label: 'terrain',
  penColor: '#161616',
  penWidth: 0.3,
  polylines: [[10, 10, 20, 20, 30, 15]],
  ...over,
});

describe('writeSvg', () => {
  it('declares the page in millimetres', () => {
    const svg = writeSvg({ page, layers: [layer()] });
    expect(svg).toContain('width="297mm"');
    expect(svg).toContain('height="210mm"');
  });

  it('gives the viewBox the same numbers as the physical size', () => {
    // This identity is what makes one user unit equal one millimetre.
    const svg = writeSvg({ page, layers: [layer()] });
    expect(svg).toContain('viewBox="0 0 297 210"');
  });

  it('writes each layer as an Inkscape layer group', () => {
    const svg = writeSvg({ page, layers: [layer()] });
    expect(svg).toContain('inkscape:groupmode="layer"');
    expect(svg).toContain('inkscape:label="terrain"');
    expect(svg).toContain('id="terrain"');
  });

  it('declares the Inkscape namespace when it uses it', () => {
    const svg = writeSvg({ page, layers: [layer()] });
    expect(svg).toContain('xmlns:inkscape=');
  });

  it('carries stroke on the group for tools that ignore Inkscape attributes', () => {
    const svg = writeSvg({ page, layers: [layer()] });
    expect(svg).toMatch(/stroke="#161616"/);
    expect(svg).toMatch(/stroke-width="0.3"/);
  });

  it('puts stroke and width on every path, not only on the group', () => {
    // Simple viewers do not apply inherited presentation attributes, and render
    // a page of paths that inherit their stroke as blank.
    const svg = writeSvg({
      page,
      layers: [layer({ polylines: [[0, 0, 1, 1], [2, 2, 3, 3]] })],
    });
    const paths = svg.match(/<path [^>]*>/g);
    expect(paths).toHaveLength(2);
    for (const path of paths) {
      expect(path).toContain('stroke="#161616"');
      expect(path).toContain('stroke-width="0.3"');
    }
  });

  it('never fills a path', () => {
    const svg = writeSvg({ page, layers: [layer()] });
    expect(svg).toContain('fill="none"');
    expect(svg).not.toMatch(/<path[^>]*fill="(?!none)/);
  });

  it('never emits a dash array, which plotter toolchains handle inconsistently', () => {
    const svg = writeSvg({
      page,
      layers: [layer({ polylines: [[0, 0, 1, 1], [2, 2, 3, 3]] })],
    });
    expect(svg).not.toContain('stroke-dasharray');
  });

  it('writes one path per polyline', () => {
    const svg = writeSvg({
      page,
      layers: [layer({ polylines: [[0, 0, 1, 1], [2, 2, 3, 3], [4, 4, 5, 5]] })],
    });
    expect(svg.match(/<path /g)).toHaveLength(3);
  });

  it('keeps layers separate and in order', () => {
    const svg = writeSvg({
      page,
      layers: [layer(), layer({ id: 'route-1', label: 'route-1', penColor: '#c02020' })],
    });
    expect(svg.indexOf('id="terrain"')).toBeLessThan(svg.indexOf('id="route-1"'));
    expect(svg).toContain('#c02020');
  });

  it('drops polylines with fewer than two points', () => {
    const svg = writeSvg({ page, layers: [layer({ polylines: [[5, 5], []] })] });
    expect(svg).not.toContain('<path ');
  });

  it('rounds coordinates rather than writing full float noise', () => {
    const svg = writeSvg({
      page,
      layers: [layer({ polylines: [[1.23456789, 2.3456789, 3, 4]] })],
    });
    expect(svg).toContain('M1.235 2.346');
    expect(svg).not.toContain('1.23456789');
  });

  it('escapes a label so it cannot break out of the attribute', () => {
    const svg = writeSvg({
      page,
      layers: [layer({ label: 'a "b" & <c>' })],
    });
    expect(svg).toContain('inkscape:label="a &quot;b&quot; &amp; &lt;c&gt;"');
  });

  it('omits a background rect unless asked for one', () => {
    expect(writeSvg({ page, layers: [layer()] })).not.toContain('id="background"');
    const withBg = writeSvg({ page, layers: [layer()], background: '#F7F2E8' });
    expect(withBg).toContain('id="background"');
    expect(withBg).toContain('#F7F2E8');
  });
});

describe('plotter hints', () => {
  const page = createPage({ paper: 'A4', margin: 10 });
  const groupOf = (layer) => writeSvg({ page, layers: [{ id: 'l', penColor: '#000', penWidth: 0.3, polylines: [[0, 0, 1, 1]], ...layer }] })
    .split('\n').find((line) => line.includes('<g '));

  it('says nothing about a plain layer', () => {
    expect(groupOf({})).not.toContain('data-');
  });

  it('marks dots, which must not be merged, retraced or dropped as short', () => {
    expect(groupOf({ dots: true })).toContain('data-dots="true"');
  });

  it('marks a layer whose gaps are drawing', () => {
    expect(groupOf({ noMerge: true })).toContain('data-no-merge="true"');
  });

  it('gives the smallest deliberate gap in millimetres, when known', () => {
    expect(groupOf({ minGap: 0.8 })).toContain('data-min-gap="0.8"');
    expect(groupOf({ minGap: 0 })).not.toContain('data-min-gap');
  });
});

describe('attribution', () => {
  const page = createPage({ paper: 'A5', margin: 5 });

  it('is absent when nothing requires it', () => {
    const svg = writeSvg({ page, layers: [] });
    expect(svg).not.toContain('dc:rights');
  });

  it('travels with the drawing, as a comment and as dc:rights', () => {
    const svg = writeSvg({ page, layers: [], attribution: 'Data: Example Agency, CC-BY-4.0' });
    expect(svg).toContain('<!-- Data: Example Agency, CC-BY-4.0 -->');
    expect(svg).toContain('<dc:rights>Data: Example Agency, CC-BY-4.0</dc:rights>');
  });

  it('cannot be made to break the comment it sits in', () => {
    const svg = writeSvg({ page, layers: [], attribution: 'a -- b --' });
    const comment = svg.match(/<!--[\s\S]*?-->/)[0];
    expect(comment.slice(4, -3)).not.toContain('--');
  });
});
