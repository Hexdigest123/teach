import { getContext, setContext } from 'svelte';

const key = Symbol('course-accent-preview');

/** A colour a page shows for its course before it is saved, such as the one chosen in the settings. */
export interface AccentPreview {
	current: string | null;
}

/** The course layout keeps the preview, and draws its frame in it while one is set. */
export function provideAccentPreview(): AccentPreview {
	const preview = $state<AccentPreview>({ current: null });
	setContext(key, preview);
	return preview;
}

/** Shows `accent` in the frame of the course while the calling component is on screen. */
export function previewAccent(accent: () => string): void {
	const preview = getContext<AccentPreview | undefined>(key);
	$effect(() => {
		if (preview === undefined) return;
		preview.current = accent();
		return () => {
			preview.current = null;
		};
	});
}
