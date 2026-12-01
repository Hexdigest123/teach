/** The pictures of the game layer: flame and bolt, one for each quest and badge, and the lesson path. */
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
	'check',
	'chest',
	'chest-open',
	'lock',
	'book',
	'dumbbell',
	'flag'
] as const;
export type GlyphName = (typeof glyphNames)[number];
