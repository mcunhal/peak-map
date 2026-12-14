import { describe, it, expect } from 'vitest';
import { PANEL_STAGES, stageOfControl } from './panelStages';

/** A stand-in root that finds `[data-stage="x"] <sel>` from a table. */
const root = (table) => ({
  querySelector: (q) => {
    const m = q.match(/^\[data-stage="([^"]+)"\] (.*)$/);
    return m && (table[m[1]] || []).includes(m[2]) ? {} : null;
  },
});

describe('panel stages', () => {
  it('lists the six stages in rail order', () => {
    expect(PANEL_STAGES.map((s) => s.label)).toEqual(['Area', 'Terrain', 'Layers', 'Overlays', 'Sheet', 'Output']);
  });

  it('stays put when the current stage owns the control, else names the owner', () => {
    const r = root({ sheet: ['[data-info="paper"]'], layers: ['[data-info="x"]'] });
    expect(stageOfControl(r, '[data-info="x"]', 'layers')).toBe(null);
    expect(stageOfControl(r, '[data-info="paper"]', 'layers')).toBe('sheet');
    expect(stageOfControl(r, '[data-info="nowhere"]', 'layers')).toBe(null);
  });
});
