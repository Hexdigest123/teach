<script lang="ts">
	import type { GlyphName } from './glyphs.ts';

	interface Props {
		name: GlyphName;
		/** Filled with the colour of the element, or only its outline. */
		lit?: boolean;
		/** The colour tokens of the element: streak, xp or mastered. */
		tone?: 'streak' | 'xp' | 'mastered' | 'on-gold';
		/** Edge colour override, as a CSS colour: the blue edge of a freeze. */
		edge?: string;
		class?: string;
	}

	let { name, lit = true, tone = 'streak', edge, class: className }: Props = $props();

	// Drawn on a 24 by 24 grid with round strokes. Game glyphs are not in the icon registry on
	// purpose: a reward and a verdict never share a drawing.
	const paths: Record<GlyphName, string> = {
		flame:
			'M12 2.5c.6 3.4 5.5 5.6 5.5 10.6a5.5 5.5 0 0 1-11 0c0-2.2 1.1-3.6 2.2-4.7.2 1.4.9 2.3 1.9 2.8C10.1 8.2 10.4 5 12 2.5z',
		bolt: 'M13.5 2.5 5 13.5h6l-1 8 8.5-11h-6z',
		session: 'M5 12.5l4.5 4.5L19 7.5',
		return: 'M5 12a7 7 0 1 0 2.2-5.1M5 4.5v4h4',
		repair: 'M14.5 6.5a4 4 0 0 0-5 5L4.5 16.5l3 3 5-5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z',
		seed: 'M12 20v-8m0 0c0-4 3-6.5 7-6.5 0 4-3 6.5-7 6.5zm0 3c0-3-2.5-5-6-5 0 3 2.5 5 6 5z',
		week: 'M5 6.5h14v12H5zM5 10.5h14M9 4v4M15 4v4',
		start: 'M8 5.5v13l11-6.5z',
		target:
			'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zm0 5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
		star: 'M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-3-5.4 3 1.1-6-4.5-4.2 6.1-.8z',
		eye: 'M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6zm9.5-2.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
		balance: 'M12 4v16M5 20h14M5 8h14M5 8l-2.5 6h5zm14 0-2.5 6h5z',
		clock: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2',
		check: 'M5 12.5l4.5 4.5L19 7.5',
		// The lesson path: a chest closed and open, the padlock of a locked lesson, the book of an
		// introduction, the dumbbell of a review and the flag of a check.
		chest: 'M4 11h16v8H4zM5 11V8.5A2.5 2.5 0 0 1 7.5 6h9A2.5 2.5 0 0 1 19 8.5V11M12 11v3.5',
		'chest-open':
			'M4 12h16v7H4zM5 12l1.5-5h11l1.5 5M12 12v3M12 2.5v1.5M7.5 3.5l.8 1.2M16.5 3.5l-.8 1.2',
		lock: 'M6.5 11h11v9h-11zM8.5 11V8a3.5 3.5 0 0 1 7 0v3M12 14.5v2',
		book: 'M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13',
		dumbbell: 'M5 7.5h2.5v9H5zM16.5 7.5H19v9h-2.5zM2.5 10H5v4H2.5zM19 10h2.5v4H19zM7.5 12h9',
		flag: 'M6 20.5V4M6 4.5h11l-2.5 4 2.5 4H6'
	};
	const strokeOnly = [
		'session',
		'return',
		'week',
		'balance',
		'clock',
		'check',
		'seed',
		'chest',
		'chest-open',
		'lock',
		'book',
		'dumbbell',
		'flag'
	];
	const filledShape = $derived(lit && !strokeOnly.includes(name));
</script>

<!--
	@component
	A glyph of the game layer: flame, bolt and the pictures of quests and badges. Drawn here and
	not in the icon registry, so that no verdict icon and no game glyph is ever the other.
-->
<svg
	class={['glyph', className]}
	data-game-glyph
	viewBox="0 0 24 24"
	aria-hidden="true"
	focusable="false"
	data-tone={tone}
	data-lit={lit || undefined}
	style:--edge={edge}
>
	<path d={paths[name]} class:filled={filledShape} />
</svg>

<style>
	.glyph {
		display: block;
		width: 1.25em;
		height: 1.25em;
		flex: none;
	}

	/* A line on its own is a mark and takes the text step; around a fill it is the deep edge. */
	path {
		fill: none;
		stroke: var(--edge, var(--glyph-mark));
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	path.filled {
		fill: var(--glyph-fill);
		stroke: var(--edge, var(--glyph-deep));
	}

	.glyph[data-tone='streak'] {
		--glyph-fill: var(--streak);
		--glyph-deep: var(--streak-deep);
		--glyph-mark: var(--streak-text);
	}

	.glyph[data-tone='xp'] {
		--glyph-fill: var(--xp);
		--glyph-deep: var(--xp-deep);
		--glyph-mark: var(--xp-text);
	}

	/* Drawn on the gold of a medal: the dark ink, outline only. */
	.glyph[data-tone='on-gold'] {
		--glyph-fill: transparent;
		--glyph-deep: var(--mastered-ink);
		--glyph-mark: var(--mastered-ink);
	}

	.glyph[data-tone='mastered'] {
		--glyph-fill: var(--mastered);
		--glyph-deep: var(--mastered-deep);
		--glyph-mark: var(--mastered-text);
	}
</style>
