import { describe, it, expect } from 'vitest';
import appState from './appState';
import { qrRequest, qrCornerOf } from './renderRequest';

const state = (over) => ({ ...structuredClone({ ...appState, qrInfo: null }), ...over });
const LINK = 'https://maps.ai-forged.uk/#map=11.3/40.3217/-7.6136&v=1&b=abc1234&s=abc';

describe('the QR code in the render request', () => {
  it('is left out while off, so a sheet without one asks for what it always did', () => {
    expect(qrRequest(state({ showQr: false }), LINK)).toBeNull();
    expect(qrRequest(state({ showQr: true }), null)).toBeNull();
  });
  it('carries the matrix of the link and the pen, size and gap', () => {
    const qr = qrRequest(state({ showQr: true, qrSize: 40, qrPenWidth: 0.3, letteringGap: 2 }), LINK);
    expect(qr).toMatchObject({ show: true, size: 40, width: 0.3, gap: 2, caption: true });
    expect(qr.matrix.bits).toHaveLength(qr.matrix.size ** 2);
  });
  it('is not drawn when the link is too long for a version 15 code', () => {
    const qr = qrRequest(state({ showQr: true }), LINK + 'x'.repeat(700));
    expect(qr).toMatchObject({ show: false, matrix: null });
  });
  it('gives way to the compass in a shared corner', () => {
    expect(qrCornerOf(state({ showCompass: true, compassCorner: 'bottom-left', qrCorner: 'bottom-left' }))).toBe('bottom-right');
    expect(qrCornerOf(state({ showCompass: false, compassCorner: 'bottom-left', qrCorner: 'bottom-left' }))).toBe('bottom-left');
  });
});
