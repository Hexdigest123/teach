/**
 * Every colour in the messages, written as hex because a mail client cannot
 * resolve CSS variables or light-dark(). The values are copied from the tokens
 * in apps/web/src/lib/styles/tokens.css; palette.test.ts reads that file and
 * fails when a value here differs from its token, so the two cannot drift.
 */
export const palette = {
	light: {
		page: '#f9f6f2',
		card: '#ffffff',
		sunken: '#efece6',
		ink: '#2c2520',
		muted: '#6f6761',
		line: '#dedad3',
		lineStrong: '#8d847e',
		accent: '#65afff',
		accentDeep: '#0d6abb',
		accentInk: '#06203b',
		accentText: '#0d6abb'
	},
	dark: {
		page: '#16152c',
		card: '#22203c',
		sunken: '#0e0c20',
		ink: '#e7e7f0',
		muted: '#a8a8c1',
		line: '#373656',
		lineStrong: '#757596',
		accent: '#86bfff',
		accentDeep: '#2c78c5',
		accentInk: '#08223d',
		accentText: '#a4cfff'
	}
} as const;

export type Scheme = keyof typeof palette;
export type PaletteKey = keyof (typeof palette)['light'];

/** The token in tokens.css that each palette entry copies. */
export const tokenOf: Record<PaletteKey, string> = {
	page: 'surface',
	card: 'surface-raised',
	sunken: 'surface-sunken',
	ink: 'ink',
	muted: 'ink-muted',
	line: 'line',
	lineStrong: 'line-strong',
	accent: 'accent',
	accentDeep: 'accent-deep',
	accentInk: 'accent-ink',
	accentText: 'accent-text'
};

/**
 * What each painted part of a message uses. A role is one CSS class: the light
 * colours go inline on the element, the dark ones come from the style block, so
 * a client that drops the style block still shows a complete light message.
 */
export const roles = {
	// The page behind everything, and the text colour for whatever has none of its own.
	body: { background: 'page', color: 'ink' },
	page: { background: 'page' },
	card: { background: 'card', border: 'line' },
	heading: { color: 'ink' },
	text: { color: 'ink' },
	muted: { color: 'muted' },
	link: { color: 'accentText' },
	wordmark: { color: 'accentText' },
	// The mark and the button are the accent fill with its edge, as in the app.
	fill: { background: 'accent', border: 'accentDeep' },
	label: { color: 'accentInk' },
	bar: { background: 'accentInk' },
	code: { background: 'sunken', border: 'lineStrong', color: 'ink' }
} as const satisfies Record<
	string,
	{ background?: PaletteKey; color?: PaletteKey; border?: PaletteKey }
>;

export type Role = keyof typeof roles;

interface Paint {
	background?: PaletteKey;
	color?: PaletteKey;
	border?: PaletteKey;
}

/** The class name of a role. */
export function roleClass(role: Role): string {
	return `m-${role}`;
}

/** The declarations of a role for one scheme, border colour last so that it wins over a shorthand. */
export function roleDeclarations(role: Role, scheme: Scheme, important = false): string {
	const paint: Paint = roles[role];
	const flag = important ? ' !important' : '';
	const colours = palette[scheme];
	const declarations: string[] = [];
	if (paint.background) declarations.push(`background-color:${colours[paint.background]}${flag}`);
	if (paint.color) declarations.push(`color:${colours[paint.color]}${flag}`);
	if (paint.border) declarations.push(`border-color:${colours[paint.border]}${flag}`);
	return declarations.join(';');
}

/** The background colour of a role in the light scheme, for the bgcolor attribute. */
export function roleBackground(role: Role): string | undefined {
	const paint: Paint = roles[role];
	return paint.background ? palette.light[paint.background] : undefined;
}
