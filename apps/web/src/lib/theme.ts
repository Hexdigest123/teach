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
