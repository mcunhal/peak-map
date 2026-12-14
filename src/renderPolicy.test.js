import { describe, it, expect } from 'vitest';
import { shouldAbandon, draftDetail, needsFullRenderBeforeExport, assertExportable, shouldTrueRender } from './renderPolicy';

describe('draftDetail', () => {
  it('is a quarter of the detail, never under 150', () => {
    expect(draftDetail(900)).toBe(225);
    expect(draftDetail(400)).toBe(150);
    expect(draftDetail(1600)).toBe(400);
  });
});

describe('shouldAbandon', () => {
  it('never abandons under the two second floor', () => {
    expect(shouldAbandon(1999, [])).toBe(false);
    expect(shouldAbandon(1999, [100, 100, 100])).toBe(false);
  });
  it('abandons an outlier at three times the median', () => {
    expect(shouldAbandon(3100, [900, 1000, 1100])).toBe(true);
    expect(shouldAbandon(2900, [900, 1000, 1100])).toBe(false);
  });
  it('abandons past the floor when there is no history', () => {
    expect(shouldAbandon(2001, [])).toBe(true);
  });
});

describe('needsFullRenderBeforeExport', () => {
  it('is needed while a debounced render is pending', () => {
    expect(needsFullRenderBeforeExport({ timerPending: true, previewDraft: false })).toBe(true);
  });
  it('is needed while the preview is a draft', () => {
    expect(needsFullRenderBeforeExport({ timerPending: false, previewDraft: true })).toBe(true);
  });
  it('is not needed when nothing is pending and the preview is full', () => {
    expect(needsFullRenderBeforeExport({ timerPending: false, previewDraft: false })).toBe(false);
  });
});

describe('assertExportable', () => {
  it('refuses a draft', () => {
    expect(() => assertExportable({ draft: true })).toThrow(/draft/i);
  });
  it('accepts a full render and a missing flag', () => {
    expect(() => assertExportable({ draft: false })).not.toThrow();
    expect(() => assertExportable({})).not.toThrow();
  });
});

describe('shouldTrueRender', () => {
  it('is off in Frame mode and on otherwise', () => {
    expect(shouldTrueRender({ viewMode: 'frame' })).toBe(false);
    expect(shouldTrueRender({ viewMode: 'map' })).toBe(true);
    expect(shouldTrueRender({})).toBe(true);
  });
});
