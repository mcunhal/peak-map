#!/usr/bin/env node
/**
 * Convert Hershey single-stroke SVG fonts into the module the app draws text with.
 *
 *   node scripts/buildFonts.mjs "C:/Program Files/Inkscape/share/inkscape/extensions/svg_fonts"
 *
 * The source is the SVG-font edition Evil Mad Scientist prepared and Inkscape
 * ships (its Hershey Text extension). Those glyphs are single strokes, M and L
 * only, which is the whole point: a plotter draws a letter once, rather than
 * the outline of a letter twice.
 *
 * The licence permits conversion into any format but one, provided the
 * acknowledgements travel with the data; they are written into the module's
 * header and kept in `FONT_ACKNOWLEDGEMENT`, which the SVG writer embeds.
 *
 * Output: src/core/fonts/hershey.js. Coordinates are font units, y up from the
 * baseline, one decimal. Regenerate rather than edit by hand.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const FONTS = [
  { id: 'sans', file: 'HersheySans1.svg', name: 'Sans' },
  { id: 'serif', file: 'HersheySerifMed.svg', name: 'Serif' },
  { id: 'script', file: 'HersheyScript1.svg', name: 'Script' },
];

const source = process.argv[2];
if (!source) {
  console.error('usage: node scripts/buildFonts.mjs <svg_fonts directory>');
  process.exit(1);
}

const decode = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? m[1] : null;
};

function parsePath(d) {
  const strokes = [];
  let current = null;
  let command = null;
  let x = 0;
  let y = 0;
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
  for (let i = 0; i < tokens.length; ) {
    if (/[A-Za-z]/.test(tokens[i])) {
      command = tokens[i];
      i += 1;
      if (command === 'Z' || command === 'z') {
        if (current && current.length >= 2) current.push(current[0], current[1]);
        continue;
      }
    }
    if ('CcQq'.includes(command) && current) {
      // A handful of accented glyphs carry curves; flatten them, which is what a
      // plotter would do anyway.
      const cubic = command === 'C' || command === 'c';
      const n = cubic ? 6 : 4;
      const rel = command === 'c' || command === 'q';
      const pts = [];
      for (let k = 0; k < n; k += 2) {
        pts.push((rel ? x : 0) + Number(tokens[i + k]), (rel ? y : 0) + Number(tokens[i + k + 1]));
      }
      i += n;
      const [x1, y1, x2, y2, x3, y3] = cubic ? pts : [pts[0], pts[1], pts[0], pts[1], pts[2], pts[3]];
      for (let s = 1; s <= 8; ++s) {
        const t = s / 8;
        const u = 1 - t;
        const px = cubic
          ? u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3
          : u * u * x + 2 * u * t * x1 + t * t * x3;
        const py = cubic
          ? u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3
          : u * u * y + 2 * u * t * y1 + t * t * y3;
        current.push(Math.round(px * 10) / 10, Math.round(py * 10) / 10);
      }
      x = x3;
      y = y3;
      continue;
    }
    if (!'MLml'.includes(command)) {
      throw new Error(`Unexpected path command ${command}: these fonts are single-stroke, lines only`);
    }
    const nx = Number(tokens[i]);
    const ny = Number(tokens[i + 1]);
    i += 2;
    const relative = command === 'm' || command === 'l';
    x = relative ? x + nx : nx;
    y = relative ? y + ny : ny;
    if (command === 'M' || command === 'm' || !current) {
      current = [];
      strokes.push(current);
      // Further pairs after a move are lines, as SVG says.
      command = command === 'm' ? 'l' : 'L';
    }
    current.push(Math.round(x * 10) / 10, Math.round(y * 10) / 10);
  }
  return strokes.filter((s) => s.length >= 4);
}

const out = {};
let metadata = '';
for (const font of FONTS) {
  const svg = readFileSync(join(source, font.file), 'utf8');
  if (!metadata) metadata = (svg.match(/<metadata>([\s\S]*?)<\/metadata>/) || [, ''])[1].trim();
  const fontTag = svg.match(/<font\s[^>]*>/)[0];
  const defaultAdvance = Number(attr(fontTag, 'horiz-adv-x'));
  const glyphs = {};
  for (const m of svg.matchAll(/<glyph\s[^>]*?\/?>/g)) {
    const tag = m[0];
    const u = attr(tag, 'unicode');
    if (u === null) continue;
    const ch = decode(u);
    const advance = Number(attr(tag, 'horiz-adv-x') ?? defaultAdvance);
    const d = attr(tag, 'd');
    glyphs[ch] = { a: advance, s: d ? parsePath(d) : [] };
  }
  // The font-face cap-height attribute is not the glyphs' own; measure H.
  const h = glyphs.H;
  let cap = 0;
  for (const s of h.s) for (let i = 1; i < s.length; i += 2) cap = Math.max(cap, s[i]);
  out[font.id] = { name: font.name, capHeight: cap, glyphs };
  console.log(`${font.id}: ${Object.keys(glyphs).length} glyphs, cap height ${cap}`);
}

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, '..', 'src', 'core', 'fonts');
mkdirSync(target, { recursive: true });
const header = metadata
  .split('\n')
  .map((line) => ` * ${line}`.trimEnd())
  .join('\n');
writeFileSync(
  join(target, 'hershey.js'),
  `/**
 * Hershey single-stroke fonts, generated by scripts/buildFonts.mjs. Do not edit.
 *
${header}
 */
export const FONT_ACKNOWLEDGEMENT =
  'Hershey Fonts: originally created by Dr. A. V. Hershey while working at the U. S. National Bureau of Standards. ' +
  'The format of the font data was originally created by James Hurt, Cognition, Inc. ' +
  'SVG edition by Windell H. Oskay, www.evilmadscientist.com.';

export const FONTS = ${JSON.stringify(out)};
`
);
console.log(`wrote ${join(target, 'hershey.js')}`);
