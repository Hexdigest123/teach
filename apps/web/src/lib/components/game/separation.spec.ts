import { describe, expect, it } from 'vitest';

// 09, "Separation": a verdict colour never appears on a game element, and a game colour never
// appears inside a verdict panel. This is the exit criterion of M6 for the code; the browser test
// over the styleguide (game.svelte.spec.ts) checks the colours that are really drawn.

const verdict = ['correct', 'incorrect', 'inconclusive'];
const game = ['streak', 'xp', 'mastered'];
const steps = ['tint', 'deep', 'ink', 'text'];

/** Every way a colour token is named in a component: a custom property, a utility class or a tone. */
function mentions(source: string, names: string[]): string[] {
	const code = source.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
	const found = new Set<string>();
	for (const name of names) {
		const token = new RegExp(
			`(?:--|\\b(?:text|bg|border|fill|stroke|ring|from|to|via|outline|decoration|accent|shadow|color)-)${name}(?:-(?:${steps.join('|')}))?(?![\\w-])` +
				`|tone=["']${name}["']|tone:\\s*["']${name}["']|data-tone=["']${name}["']`,
			'g'
		);
		for (const match of code.matchAll(token)) found.add(match[0]);
	}
	return [...found];
}

const raw = (pattern: Record<string, string>) => Object.entries(pattern);

const gameFiles = raw(
	import.meta.glob('./*.svelte', { query: '?raw', import: 'default', eager: true })
);
// The files that are verdict panels: by name, wherever they live. The study screens bring theirs.
const verdictFiles = raw({
	...import.meta.glob('/src/**/*Verdict*.svelte', {
		query: '?raw',
		import: 'default',
		eager: true
	}),
	...import.meta.glob('/src/**/*verdict*/**/*.svelte', {
		query: '?raw',
		import: 'default',
		eager: true
	})
});
// The screens made of game elements, which sit beside the components.
const gameScreens = raw({
	...import.meta.glob('/src/routes/+page.svelte', {
		query: '?raw',
		import: 'default',
		eager: true
	}),
	...import.meta.glob('/src/routes/profile/*.svelte', {
		query: '?raw',
		import: 'default',
		eager: true
	})
});

describe('the separation of verdict and game colours', () => {
	it('finds the files it is about', () => {
		const names = gameFiles.map(([file]) => file);
		for (const name of [
			'GoalRing',
			'StreakStrip',
			'XpCounter',
			'QuestCard',
			'BadgeGrid',
			'BadgeMedal'
		])
			expect(names).toContain(`./${name}.svelte`);
		expect(gameScreens.length).toBeGreaterThan(1);
	});

	it('sees a mention when there is one', () => {
		expect(mentions('border: 2px solid var(--correct-deep);', verdict)).toHaveLength(1);
		expect(mentions('<span class="text-incorrect-text">', verdict)).toHaveLength(1);
		expect(mentions('<Chip tone="inconclusive">', verdict)).toHaveLength(1);
		expect(mentions('color: var(--xp-text); /* var(--correct) */', verdict)).toHaveLength(0);
		expect(mentions('<div class="bg-streak-tint">', game)).toHaveLength(1);
		expect(mentions('m.game_sound_correct()', verdict)).toHaveLength(0);
	});

	it('draws no game element in a verdict colour', () => {
		const offenders = [...gameFiles, ...gameScreens]
			.map(([file, source]) => [file, mentions(source, verdict)] as const)
			.filter(([, found]) => found.length > 0);
		expect(offenders).toEqual([]);
	});

	it('draws no verdict panel in a game colour', () => {
		const offenders = verdictFiles
			.map(([file, source]) => [file, mentions(source, game)] as const)
			.filter(([, found]) => found.length > 0);
		expect(offenders).toEqual([]);
	});

	it('uses the game colours for the game elements', () => {
		const used = new Set(gameFiles.flatMap(([, source]) => mentions(source, game)));
		expect(used.size).toBeGreaterThan(3);
	});
});
