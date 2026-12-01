import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SafeHtml } from '#lib/safe-html.ts';
import type { HintState } from '#lib/study/types.ts';
import Citations from './Citations.svelte';
import HintLadder from './HintLadder.svelte';
import LessonStrip from './LessonStrip.svelte';
import TutorPanel from './TutorPanel.svelte';

const html = (text: string) => `<p>${text}</p>` as SafeHtml;

describe('HintLadder', () => {
	it('offers the next rung with its cost in words and takes it on a click', async () => {
		const ontake = vi.fn();
		const hints: HintState = { used: 0, next: 1, given: [] };
		const screen = await render(HintLadder, { hints, ontake });
		await expect
			.element(screen.getByText(/Eine Frage zum Konzept|A question about the concept/).first())
			.toBeVisible();
		await expect.element(screen.getByText(/zählt weiterhin|still counts toward/)).toBeVisible();
		await screen.getByRole('button', { name: /Hinweis:|Hint:/ }).click();
		expect(ontake).toHaveBeenCalledTimes(1);
	});

	it('shows the rungs used with what they gave, and says so at the last rung', async () => {
		const hints: HintState = {
			used: 4,
			next: null,
			given: [
				{ rung: 1, kind: 'concept', html: html('think of the order') },
				{ rung: 4, kind: 'solution', html: html('the whole solution') }
			]
		};
		const screen = await render(HintLadder, { hints, ontake: vi.fn() });
		await expect.element(screen.getByText('think of the order')).toBeVisible();
		await expect.element(screen.getByText('the whole solution')).toBeVisible();
		await expect.element(screen.getByText(/Keine weiteren Hinweise|No more hints/)).toBeVisible();
		expect(screen.getByRole('button').elements()).toHaveLength(0);
	});
});

describe('LessonStrip', () => {
	const hint = /fehlerhaft vor|seems wrong to you/;

	it('says from the third round on that a task that seems wrong can be reported', async () => {
		const screen = await render(LessonStrip, { round: 3, count: 1 });
		await expect.element(screen.getByText(hint)).toBeVisible();
		await expect.element(screen.getByText(/Problem melden|Report a problem/)).toBeVisible();
	});

	it('says nothing of reporting in the second round', async () => {
		const screen = await render(LessonStrip, { round: 2, count: 2 });
		await expect.element(screen.getByText(/Korrigiere|Correct your mistakes/)).toBeVisible();
		expect(screen.getByText(hint).elements()).toHaveLength(0);
	});
});

describe('TutorPanel after a wrong answer', () => {
	it('names the line of the answer it starts from, and nothing when there is none', async () => {
		const props = { courseId: 'c1', sessionId: 's1', itemId: 'i1' };
		const screen = await render(TutorPanel, { ...props, fromStep: 2 });
		await expect.element(screen.getByText(/Ab deiner Zeile 2|From your line 2/)).toBeVisible();
		await screen.unmount();
		const plain = await render(TutorPanel, props);
		expect(plain.getByText(/Ab deiner Zeile|From your line/).elements()).toHaveLength(0);
	});
});

describe('Citations', () => {
	afterEach(() => vi.unstubAllGlobals());

	const passage = {
		id: 'p1',
		documentId: 'd1',
		filename: 'lecture.pdf',
		pageFrom: 3,
		pageTo: 4,
		html: html('the lecturer wrote this')
	};

	it('shows nothing when no passage is cited', async () => {
		const screen = await render(Citations, { courseId: 'c1', citations: [] });
		expect(screen.container.textContent?.trim()).toBe('');
	});

	it('opens the cited passage with its file and pages, in the lecturer’s words', async () => {
		const fetchMock = vi.fn(() => Promise.resolve(Response.json(passage)));
		vi.stubGlobal('fetch', fetchMock);
		const screen = await render(Citations, {
			courseId: 'c1',
			citations: [{ passageId: 'p1', sentence: 'It rests on the lecture.' }]
		});
		await expect.element(screen.getByText('It rests on the lecture.')).toBeVisible();
		await screen.getByRole('button', { name: /Stelle öffnen|Open the passage/ }).click();
		await expect.element(screen.getByText('the lecturer wrote this')).toBeVisible();
		await expect.element(screen.getByText(/lecture\.pdf, (Seiten|pages) 3/).first()).toBeVisible();
		expect(fetchMock).toHaveBeenCalledWith(
			'/courses/c1/study/passage/p1',
			expect.objectContaining({ headers: { accept: 'application/json' } })
		);
		await userEvent.keyboard('{Escape}');
		await expect.element(screen.getByText('the lecturer wrote this')).not.toBeVisible();
	});

	it('says in words when the passage is gone or cannot be loaded', async () => {
		vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: 404 })));
		const screen = await render(Citations, {
			courseId: 'c1',
			citations: [{ passageId: 'p2', sentence: null }]
		});
		await screen.getByRole('button', { name: /Stelle öffnen|Open the passage/ }).click();
		await expect
			.element(screen.getByText(/nicht mehr verfügbar|not available any more/))
			.toBeVisible();
	});
});
