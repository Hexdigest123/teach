import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import ProfilePage from '../../../routes/profile/+page.svelte';
import TodayPage from '../../../routes/+page.svelte';
import type { GameView } from '../../server/game/view.ts';
import GameStyleguide from './GameStyleguide.svelte';
import PageHost from './testing/PageHost.svelte';

const view: GameView = {
	xp: { week: 340, total: 1200 },
	streak: { days: 7, best: 12, freezes: 1, litToday: true },
	goal: { progress: 0.5, done: false, rest: false },
	strip: [
		{ day: '2026-03-02', state: 'goal' },
		{ day: '2026-03-03', state: 'goal' },
		{ day: '2026-03-04', state: 'freeze' },
		{ day: '2026-03-05', state: 'rest' },
		{ day: '2026-03-06', state: 'missed' },
		{ day: '2026-03-07', state: 'goal' },
		{ day: '2026-03-08', state: 'today' }
	],
	quests: [
		{ id: 'finish_session', xp: 20, done: false },
		{ id: 'meet_new', xp: 20, done: true }
	],
	weekly: { done: false, days: 2, target: 5, xp: 50 },
	badges: [
		{ kind: 'first_session', tier: 1, tierCount: 1, value: null, awardedOn: '2026-03-02' },
		{ kind: 'steady', tier: 0, tierCount: 3, value: 7, awardedOn: null },
		{ kind: 'mastered', tier: 0, tierCount: 4, value: 5, awardedOn: null }
	],
	rules: { calibrationWindow: 30, calibrationPercent: 10, longWayBackDays: 14, freshEyes: 10 }
};

const course = {
	id: 'c1',
	title: 'Linear algebra',
	subject: '',
	locale: 'en' as const,
	status: 'active' as const,
	role: 'learner' as const,
	examDate: null,
	daysRemaining: null,
	sourceCount: 0
};

const today = (game: GameView | null, mode: 'full' | 'calm' | 'off') => ({
	setting: { mode },
	courses: [course, { ...course, id: 'c2', title: 'Statistics' }],
	forecasts: [
		{ courseId: 'c1', dueCount: 7, dueMinutes: 12, newSkills: 2, nextInDays: null },
		{ courseId: 'c2', dueCount: 0, dueMinutes: 0, newSkills: 0, nextInDays: 2 }
	],
	primaryCourseId: 'c1',
	totals: { dueCount: 7, dueMinutes: 12, newSkills: 2, nextInDays: null },
	game
});

const profile = (game: GameView | null, mode: 'full' | 'calm' | 'off') => ({
	person: { name: 'Ada Lovelace', email: 'ada@example.org' },
	setting: { mode },
	game
});

/** What each element of the game layer leaves in the markup. */
const gameMarkup = [
	'[data-xp-counter]',
	'[data-goal-ring]',
	'[data-streak-strip]',
	'[data-quest]',
	'[data-medal]',
	'[data-game-glyph]',
	'svg.mascot'
];
const gameWords = /\bxp\b|quest|streak|serie|badge|abzeichen|medaille|\bziel\b|goal/i;

/** The links that start a session. */
const studyLinks = (container: HTMLElement) =>
	container.querySelectorAll('a[href$="/study"]').length;

describe('the Today screen and the game elements setting', () => {
	it('shows the counters, the quests and the mascot at full and at calm', async () => {
		for (const mode of ['full', 'calm'] as const) {
			const screen = await render(PageHost, {
				page: TodayPage as never,
				data: today(view, mode),
				setting: { mode, sound: false }
			});
			expect(screen.container.querySelector('[data-xp-counter]')).not.toBeNull();
			expect(screen.container.querySelector('[data-goal-ring]')).not.toBeNull();
			expect(screen.container.querySelectorAll('[data-quest]')).toHaveLength(2);
			expect(screen.container.querySelector('svg.mascot')).not.toBeNull();
			// The forecast greeting and the two course cards; the due and the new lines start a session.
			expect(screen.container.textContent).toContain('12');
			expect(studyLinks(screen.container)).toBeGreaterThanOrEqual(2);
			await screen.unmount();
		}
	});

	it('leaves nothing of the game layer in the markup with the setting at off', async () => {
		const screen = await render(PageHost, {
			page: TodayPage as never,
			data: today(null, 'off'),
			setting: { mode: 'off', sound: true }
		});
		for (const selector of gameMarkup)
			expect(screen.container.querySelector(selector), selector).toBeNull();
		expect(screen.container.textContent ?? '').not.toMatch(gameWords);
		// One plain line takes the place of the counters, and the cards are still there.
		expect(screen.container.textContent).toContain('12');
		expect(studyLinks(screen.container)).toBeGreaterThanOrEqual(2);
	});

	it('draws no mascot in the empty state with the setting at off', async () => {
		const empty = { ...today(null, 'off'), courses: [], forecasts: [], primaryCourseId: null };
		const screen = await render(PageHost, {
			page: TodayPage as never,
			data: empty,
			setting: { mode: 'off', sound: false }
		});
		expect(screen.container.querySelector('svg.mascot')).toBeNull();
		expect(screen.container.querySelector('a[href="/courses/new"]')).not.toBeNull();
	});

	it('holds the count-ups and bursts still at calm and at off, and not at full', async () => {
		const read = async (mode: 'full' | 'calm' | 'off') => {
			const screen = await render(PageHost, {
				page: TodayPage as never,
				data: today(mode === 'off' ? null : view, mode),
				setting: { mode, sound: false }
			});
			const main = screen.container.querySelector('main')!;
			const value = getComputedStyle(main).getPropertyValue('--motion-duration-burst').trim();
			await screen.unmount();
			return value;
		};
		expect(await read('full')).not.toBe('0ms');
		expect(await read('calm')).toBe('0ms');
		expect(await read('off')).toBe('0ms');
	});
});

describe('the profile and the game elements setting', () => {
	it('shows the streak strip, the XP, the quests and the badge grid with its rules', async () => {
		const screen = await render(PageHost, {
			page: ProfilePage as never,
			data: profile(view, 'full'),
			setting: { mode: 'full', sound: false }
		});
		expect(screen.container.querySelectorAll('[data-streak-strip] li')).toHaveLength(7);
		expect(screen.container.querySelectorAll('[data-medal]')).toHaveLength(3);
		// The badges not earned are dashed silhouettes with their rule under them.
		expect(screen.container.querySelectorAll('[data-medal]:not([data-earned])')).toHaveLength(2);
		expect(screen.container.textContent).toMatch(/7/);
		expect(screen.container.querySelectorAll('[data-xp-counter]')).toHaveLength(2);
		expect(screen.container.querySelectorAll('input[type="radio"]')).toHaveLength(3);
	});

	it('is the setting and nothing else with the game elements off', async () => {
		const screen = await render(PageHost, {
			page: ProfilePage as never,
			data: profile(null, 'off'),
			setting: { mode: 'off', sound: false }
		});
		for (const selector of gameMarkup)
			expect(screen.container.querySelector(selector), selector).toBeNull();
		// The switch stays, so that the person can turn the game elements on again.
		expect(screen.container.querySelectorAll('input[type="radio"]')).toHaveLength(3);
		const checked = screen.container.querySelector(
			'input[type="radio"]:checked'
		) as HTMLInputElement;
		expect(checked.value).toBe('off');
	});
});

describe('the styleguide of the game layer', () => {
	/** Every colour a token names in the current theme, as the browser resolves it. */
	function resolved(names: string[]): Set<string> {
		const probe = document.createElement('span');
		document.body.append(probe);
		const colours = new Set<string>();
		for (const name of names)
			for (const step of ['-tint', '', '-deep', '-ink', '-text']) {
				probe.style.color = `var(--${name}${step})`;
				colours.add(getComputedStyle(probe).color);
			}
		probe.remove();
		return colours;
	}

	/** The colours drawn in a section: text, background, borders, fills and strokes. */
	function drawn(root: Element): Set<string> {
		const colours = new Set<string>();
		for (const element of [root, ...root.querySelectorAll('*')]) {
			const style = getComputedStyle(element);
			for (const property of [
				'color',
				'backgroundColor',
				'borderTopColor',
				'borderRightColor',
				'borderBottomColor',
				'borderLeftColor',
				'fill',
				'stroke'
			] as const)
				colours.add(style[property]);
		}
		return colours;
	}

	for (const theme of ['light', 'dark'] as const) {
		it(`draws no game element in a verdict colour, in the ${theme} theme`, async () => {
			document.documentElement.dataset.theme = theme;
			try {
				const screen = await render(GameStyleguide);
				const section = screen.container.querySelector('[data-sg-game]')!;
				const colours = drawn(section);
				const verdicts = resolved(['correct', 'incorrect', 'inconclusive']);
				const games = resolved(['streak', 'xp', 'mastered']);
				expect([...colours].filter((colour) => verdicts.has(colour))).toEqual([]);
				// The test sees the game colours that are there: it does not pass over an empty section.
				expect([...colours].filter((colour) => games.has(colour)).length).toBeGreaterThan(3);
				await screen.unmount();
			} finally {
				delete document.documentElement.dataset.theme;
			}
		});
	}
});
