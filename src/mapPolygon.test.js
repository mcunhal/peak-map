import { describe, it, expect } from 'vitest';
import {
  startPolygon, addVertex, nearFirst, closeIfNearFirst, finish, cancel, ringOf, polygonsGeoJSON,
} from './mapPolygon';

// One degree is 100 px, so tolerances are easy to read.
const project = ([lng, lat]) => [lng * 100, -lat * 100];

const square = () => [[0, 0], [1, 0], [1, 1], [0, 1]].reduce((s, p) => addVertex(s, p), startPolygon());

describe('map polygon drawing', () => {
  it('starts empty and adds vertices in order', () => {
    const s = square();
    expect(s.status).toBe('drawing');
    expect(s.vertices).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]]);
  });

  it('does not change the session it was given', () => {
    const s = startPolygon();
    addVertex(s, [1, 1]);
    expect(s.vertices).toEqual([]);
  });

  it('drops a repeated click on the last vertex, exact or within the pixel tolerance', () => {
    let s = addVertex(startPolygon(), [0, 0]);
    s = addVertex(s, [0, 0]);
    s = addVertex(s, [0.01, 0.01], project, 3);
    expect(s.vertices).toEqual([[0, 0]]);
    s = addVertex(s, [0.1, 0], project, 3);
    expect(s.vertices).toHaveLength(2);
  });

  it('closes when a click lands within the tolerance of the first vertex', () => {
    const s = closeIfNearFirst(square(), [0.05, 0.05], project, 10);
    expect(s.status).toBe('done');
    expect(ringOf(s)).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]]);
  });

  it('does not close on a click away from the first vertex', () => {
    const s = square();
    expect(closeIfNearFirst(s, [0.5, 0.5], project, 10)).toBe(s);
    expect(nearFirst(s, [0.5, 0.5], project, 10)).toBe(false);
    expect(nearFirst(s, [0.05, 0], project, 10)).toBe(true);
  });

  it('does not close on the first vertex before there are three', () => {
    const s = [[0, 0], [1, 0]].reduce((a, p) => addVertex(a, p), startPolygon());
    expect(closeIfNearFirst(s, [0, 0], project, 10)).toBe(s);
  });

  it('finishes (double-click) with three or more vertices', () => {
    const s = finish(square());
    expect(s.status).toBe('done');
    expect(ringOf(s)).toHaveLength(4);
  });

  it('cancels on finish with fewer than three vertices', () => {
    const s = finish([[0, 0], [1, 0]].reduce((a, p) => addVertex(a, p), startPolygon()));
    expect(s.status).toBe('cancelled');
    expect(ringOf(s)).toBe(null);
  });

  it('cancels (Escape) and then ignores further input', () => {
    const s = cancel(square());
    expect(s.status).toBe('cancelled');
    expect(addVertex(s, [5, 5])).toBe(s);
    expect(finish(s)).toBe(s);
    expect(ringOf(s)).toBe(null);
  });

  it('does not reopen a finished session', () => {
    const s = finish(square());
    expect(cancel(s)).toBe(s);
    expect(addVertex(s, [5, 5])).toBe(s);
  });

  describe('polygonsGeoJSON', () => {
    it('is an empty collection with nothing to show', () => {
      expect(polygonsGeoJSON([], null)).toEqual({ type: 'FeatureCollection', features: [] });
      expect(polygonsGeoJSON(undefined, undefined).features).toEqual([]);
    });

    it('closes each ring and tags it as an area', () => {
      const ring = [[0, 0], [1, 0], [1, 1]];
      const { features } = polygonsGeoJSON([ring], null);
      expect(features).toHaveLength(1);
      expect(features[0].properties.kind).toBe('area');
      expect(features[0].geometry).toEqual({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] });
      expect(ring).toHaveLength(3);
    });

    it('skips a ring with fewer than three points', () => {
      expect(polygonsGeoJSON([[[0, 0], [1, 1]]], null).features).toEqual([]);
    });

    it('shows a draft as a line and a point per vertex, the first marked', () => {
      const draft = addVertex(addVertex(startPolygon(), [0, 0]), [1, 0]);
      const { features } = polygonsGeoJSON([], draft);
      expect(features.map((f) => f.properties.kind)).toEqual(['draft', 'vertex', 'vertex']);
      expect(features[0].geometry.coordinates).toEqual([[0, 0], [1, 0]]);
      expect(features[1].properties.first).toBe(true);
      expect(features[2].properties.first).toBe(false);
    });

    it('shows one vertex without a line', () => {
      const { features } = polygonsGeoJSON([], addVertex(startPolygon(), [2, 3]));
      expect(features.map((f) => f.properties.kind)).toEqual(['vertex']);
    });
  });
});
