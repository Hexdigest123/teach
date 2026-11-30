/** The pictures of the game layer: flame and bolt, and one for each quest and badge. */
export const glyphNames = [
	'flame',
	'bolt',
	'session',
	'return',
	'repair',
	'seed',
	'week',
	'start',
	'target',
	'star',
	'eye',
	'balance',
	'clock',
	'check'
] as const;
export type GlyphName = (typeof glyphNames)[number];
