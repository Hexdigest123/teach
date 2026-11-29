export const themes = ['system', 'light', 'dark'] as const;
export type Theme = (typeof themes)[number];

export const themeCookie = 'theme';

/** Anything that is not a known theme means "follow the system". */
export function parseTheme(value: string | null | undefined): Theme {
	return themes.find((theme) => theme === value) ?? 'system';
}

/** The content of the color-scheme meta tag for a theme. */
export function colorScheme(theme: Theme): string {
	return theme === 'system' ? 'light dark' : theme;
}

/**
 * The colours of styles/tokens.css that have one job each. Every one comes in
 * five steps: `-tint`, the fill without a suffix, `-deep`, `-ink` and `-text`.
 */
export const roleColours = [
	'accent',
	'correct',
	'incorrect',
	'inconclusive',
	'practice',
	'check',
	'streak',
	'xp',
	'mastered',
	'danger'
] as const;
export type RoleColour = (typeof roleColours)[number];

/** The eight colours a course can take. Identity only, never meaning. */
export const courseColours = [
	'red',
	'orange',
	'yellow',
	'green',
	'teal',
	'blue',
	'violet',
	'pink'
] as const;
export type CourseColour = (typeof courseColours)[number];

export const colourSteps = ['-tint', '', '-deep', '-ink', '-text'] as const;
