/**
 * Slider ranges for the layer settings: `[min, max, step]`, in the units the
 * setting is shown in (millimetres, degrees, a count).
 *
 * The slider is the quick way; the number box beside it still takes any value,
 * so a range only needs to cover what is sensible, not what is possible. Keyed
 * by option key, because one key (separation, spacing) means the same thing in
 * every technique that has it.
 *
 * Every number setting has a range here unless it is listed in
 * `RANGE_EXCEPTIONS`, and every default lies inside its range
 * (optionRanges.test.js).
 */
export const OPTION_RANGES = {
  // Ridge lines
  rowCount: [10, 400, 1],
  bridgeGap: [0, 5, 0.1],
  // Contours
  count: [2, 100, 1],
  classes: [2, 8, 1],
  // Streamlines, curvature, ridges and valleys, hachures
  separation: [0.5, 15, 0.1],
  curvatureScale: [0.5, 10, 0.1],
  curvatureThreshold: [0, 1, 0.01],
  featureScale: [0.3, 6, 0.1],
  featureThreshold: [0, 1, 0.01],
  featureMinLength: [0, 30, 0.5],
  minStroke: [0.1, 5, 0.1],
  maxStroke: [0.5, 15, 0.1],
  gap: [0, 5, 0.1],
  hachureSpacing: [0.3, 5, 0.05],
  // Rock and scree
  cliffSlope: [10, 80, 1],
  screeSlope: [5, 70, 1],
  rockSpacing: [0.3, 4, 0.05],
  rockLength: [0.3, 5, 0.05],
  screeDensity: [0, 1, 0.01],
  // Water
  riverCatchment: [0.01, 2, 0.01],
  coastSmoothing: [0, 5, 0.1],
  coastMinSize: [0, 60, 1],
  seaWaveStyle: [0, 1, 0.01],
  seaWaveSize: [0.3, 5, 0.1],
  seaJoinEvery: [1, 6, 1],
  seaSpacing: [1, 15, 0.5],
  seaCoastGap: [0, 5, 0.1],
  seaSailboats: [0, 20, 1],
  seaRowboats: [0, 20, 1],
  seaSteamships: [0, 20, 1],
  seaSharks: [0, 20, 1],
  seaWhirlpools: [0, 20, 1],
  seaWhales: [0, 20, 1],
  seaSailboatSize: [3, 30, 0.5],
  seaRowboatSize: [3, 30, 0.5],
  seaSteamshipSize: [3, 30, 0.5],
  seaSharkSize: [3, 30, 0.5],
  seaWhirlpoolSize: [3, 30, 0.5],
  seaWhaleSize: [3, 30, 0.5],
  seaWhirlTurns: [1, 8, 0.25],
  seaWhirlArms: [1, 3, 1],
  seaWhirlOpenness: [0.5, 3, 0.05],
  // Light and shading
  shadowAltitude: [1, 60, 1],
  shadowSpacing: [0.3, 4, 0.05],
  shadowAngle: [0, 180, 1],
  crossDirections: [1, 4, 1],
  crossSpacing: [0.3, 4, 0.05],
  crossAngle: [0, 180, 1],
  angle: [0, 180, 1],
  toneLevels: [1, 5, 1],
  toneThreshold: [0, 0.5, 0.01],
};

/** Number settings deliberately left as a plain box, and why. */
export const RANGE_EXCEPTIONS = {
  // A seed is a name for a shuffle, not an amount: no value is "more".
  seaSeed: 'a seed has no scale',
  // Pen defaults are overrides of a sheet value: blank means "use the sheet's",
  // which a slider cannot show.
  spacing: 'override of the sheet value',
  dotSpacing: 'override of the sheet value',
  dotLength: 'override of the sheet value',
};

/** The slider range for an option, or null when it has none. */
export function rangeFor(option) {
  if (option.kind !== 'number') return null;
  return OPTION_RANGES[option.key] || null;
}
