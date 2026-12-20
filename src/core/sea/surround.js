/**
 * What surrounds a sea monster: fog lying on the water round it, a whirlpool
 * under it, ripples, or a splash. Pure, in mm.
 *
 * The surround is one of the seed's choices, like the monster's recipe, and
 * the body makes room for it: with a surround the body takes `size / SPREAD`
 * of the width, whether or not the pen then lets the surround be drawn.
 */

export const SURROUNDS = ['random', 'none', 'fog', 'whirlpool', 'ripples', 'splash'];

/** How much wider than its body a monster is with each surround. */
export const SPREAD = { none: 1, fog: 1.6, whirlpool: 1.4, ripples: 1.3, splash: 1.15 };

/** How often the seed picks each, when the setting leaves it to chance. */
export const SURROUND_WEIGHTS = { none: 35, fog: 25, whirlpool: 15, ripples: 15, splash: 10 };
