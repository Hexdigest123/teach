import { render } from 'vitest-browser-svelte';
import { userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { m } from '#lib/paraglide/messages.js';
import type { SessionSummary } from '#lib/summary/types.ts';
import { noopEffects, type Effects } from '#lib/motion/effects.ts';
import SessionSummaryView from './SessionSummary.svelte';

type Done = Extract<SessionSummary, { state: 'done' }>;

const summary = (patch: Partial<Done> = {}): Done => ({
	state: 'done',
	course: { id: 'course', title: 'Linear algebra' },
	sessionId: 'session',
	mode: 'full',
	sound: false,
	minutes: 12,
	taskCount: 11,
	moved: [
		{ skillId: 's1', name: 'Matrices', from: 'learning', to: 'consolidating' },
		{ skillId: 's2', name: 'Vectors', from: 'consolidating', to: 'mastered' }
	],
	returns: [
		{ date: '2026-12-01', days: 1, count: 2 },
		{ date: '2026-12-04', days: 4, count: 1 }
	],
	keepGoing: true,
	lesson: null,
	returnTo: 'home',
	game: {
		xp: {
			earned: 85,
			total: 240,
			parts: [
				{ kind: 'task', xp: 60, count: 6 },
				{ kind: 'correct', xp: 25, count: 5 }
			]
		},
		goal: { fresh: true },
		streak: { days: 7, ticked: true, milestone: 7 },
		quests: [{ id: 'finish_session', xp: 20 }],
		badges: [{ kind: 'steady', tier: 1 }]
	},
	...patch
});

/** Effects that count how often anything moved; a test never waits for a timeline. */
function spyEffects() {
	const calls = { countUp: 0, burst: 0, flame: 0, flyChip: 0 };
	const effects: Effects = {
		countUp: (options) => {
			calls.countUp += 1;
			return noopEffects.countUp(options);
		},
		burst: (container, options) => {
			calls.burst += 1;
			return noopEffects.burst(container, options);
		},
		flame: (element, options) => {
			calls.flame += 1;
			return noopEffects.flame(element, options);
		},
		flyChip: (chip, options) => {
			calls.flyChip += 1;
			return noopEffects.flyChip(chip, options);
		}
	};
	return { calls, effects };
}

describe('SessionSummary', () => {
	it('shows what the session was: the line, the counters, what moved and what comes back when', async () => {
		const { effects } = spyEffects();
		const screen = await render(SessionSummaryView, {
			summary: summary(),
			effects,
			reducedMotion: false
		});
		await expect.element(screen.getByText(m.summary_line_other({ count: 11 }))).toBeVisible();
		await expect.element(screen.getByText(m.summary_xp_total({ total: 240 }))).toBeVisible();
		await expect.element(screen.getByText('Matrices')).toBeVisible();
		await expect.element(screen.getByText('Vectors').first()).toBeVisible();
		await expect
			.element(screen.getByText(m.summary_returns_tomorrow_other({ count: 2 })))
			.toBeVisible();
		await expect.element(screen.getByText(m.summary_returns_later_one({ days: 4 }))).toBeVisible();
		// No accuracy and no score.
		expect(screen.container.textContent).not.toMatch(/%|accuracy|Genauigkeit|score|Punkte/i);
		const done = screen.getByRole('link', { name: m.summary_done() });
		await expect.element(done).toBeVisible();
		await expect.element(screen.getByRole('link', { name: m.summary_keep_going() })).toBeVisible();
	});

	it('leads back to the practice hub after its session over the due skills', async () => {
		const screen = await render(SessionSummaryView, {
			summary: summary({ returnTo: 'practice', keepGoing: false }),
			effects: noopEffects
		});
		const back = screen.getByRole('link', { name: m.fix_summary_back_practice() });
		await expect.element(back).toHaveAttribute('href', expect.stringMatching(/\/practice$/));
		expect(screen.getByRole('link', { name: m.summary_done() }).elements()).toHaveLength(0);
	});

	it('offers Keep going only when more work is due', async () => {
		const screen = await render(SessionSummaryView, {
			summary: summary({ keepGoing: false }),
			effects: noopEffects
		});
		await expect.element(screen.getByRole('link', { name: m.summary_done() })).toBeVisible();
		expect(screen.getByRole('link', { name: m.summary_keep_going() }).elements()).toHaveLength(0);
	});

	it('plays the celebration at full: the count up, the burst and the flame, then the cards one at a time', async () => {
		const { calls, effects } = spyEffects();
		const screen = await render(SessionSummaryView, {
			summary: summary(),
			effects,
			reducedMotion: false
		});
		await expect.poll(() => calls.burst).toBeGreaterThanOrEqual(1);
		expect(calls.countUp).toBe(2);
		await expect.poll(() => calls.flame).toBeGreaterThanOrEqual(1);

		// The cards come in the fixed order, each dismissed with one key.
		const heading = (name: string) => screen.getByRole('heading', { name });
		await expect.element(heading(m.summary_card_mastered())).toBeVisible();
		await userEvent.keyboard('{Escape}');
		await expect.element(heading(m.summary_card_streak({ days: 7 }))).toBeVisible();
		await userEvent.keyboard('{Escape}');
		await expect.element(heading(m.summary_card_quest())).toBeVisible();
		await userEvent.keyboard('{Escape}');
		await expect.element(heading(m.summary_card_badge())).toBeVisible();
		await userEvent.keyboard('{Escape}');
		await expect.poll(() => document.querySelectorAll('dialog[open]').length).toBe(0);
	});

	it('at calm shows the same things and the same cards, and nothing moves', async () => {
		const { calls, effects } = spyEffects();
		const screen = await render(SessionSummaryView, {
			summary: summary({ mode: 'calm' }),
			effects
		});
		await expect.element(screen.getByText(m.summary_xp_total({ total: 240 }))).toBeVisible();
		await expect
			.element(screen.getByRole('heading', { name: m.summary_card_mastered() }))
			.toBeVisible();
		expect(calls).toEqual({ countUp: 0, burst: 0, flame: 0, flyChip: 0 });
	});

	it('at full with reduced motion moves nothing either', async () => {
		const { calls, effects } = spyEffects();
		const screen = await render(SessionSummaryView, {
			summary: summary(),
			effects,
			reducedMotion: true
		});
		await expect.element(screen.getByText(m.summary_xp_total({ total: 240 }))).toBeVisible();
		expect(calls).toEqual({ countUp: 0, burst: 0, flame: 0, flyChip: 0 });
	});

	it('with the game elements off shows one plain line, what moved and what comes back, and nothing else', async () => {
		const { calls, effects } = spyEffects();
		const screen = await render(SessionSummaryView, {
			summary: summary({ mode: 'off', game: null }),
			effects
		});
		await expect.element(screen.getByText(m.game_session_line({ minutes: 12 }))).toBeVisible();
		await expect.element(screen.getByText('Matrices')).toBeVisible();
		await expect
			.element(screen.getByText(m.summary_returns_tomorrow_other({ count: 2 })))
			.toBeVisible();
		const text = screen.container.textContent ?? '';
		expect(text).not.toMatch(/XP/);
		expect(
			screen.container.querySelector('svg.mascot, [data-game-glyph], [data-goal-ring]')
		).toBeNull();
		expect(document.querySelectorAll('dialog[open]').length).toBe(0);
		expect(calls).toEqual({ countUp: 0, burst: 0, flame: 0, flyChip: 0 });
	});

	it('tells what the XP consisted of on request', async () => {
		// Without cards, so that no dialog is in front.
		const base = summary();
		const screen = await render(SessionSummaryView, {
			summary: summary({
				moved: [],
				game: {
					...base.game!,
					streak: { days: 3, ticked: true, milestone: null },
					quests: [],
					badges: []
				}
			}),
			effects: noopEffects
		});
		await screen.getByText(m.summary_xp_parts()).click();
		await expect.element(screen.getByText(m.summary_xp_kind_task())).toBeVisible();
		await expect.element(screen.getByText('+60')).toBeVisible();
	});

	it('stops what is playing and clears the queue when the page is left', async () => {
		const skip = vi.fn();
		const effects: Effects = {
			...noopEffects,
			countUp: () => ({ finished: new Promise<void>(() => {}), skip })
		};
		const screen = await render(SessionSummaryView, {
			summary: summary(),
			effects,
			reducedMotion: false
		});
		await expect.poll(() => document.querySelectorAll('[data-goal-ring]').length).toBe(1);
		await screen.unmount();
		expect(skip).toHaveBeenCalled();
		expect(document.querySelectorAll('dialog[open]').length).toBe(0);
	});
});
