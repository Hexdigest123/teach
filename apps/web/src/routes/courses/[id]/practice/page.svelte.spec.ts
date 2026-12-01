import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import Page from './+page.svelte';

const data = (dueCount: number, strengthen: { id: string; name: string }[] = []) => ({
	course: { id: 'c1', title: 'Analysis' },
	dueCount,
	dueMinutes: 12,
	nextInDays: 2,
	nothingDue: false,
	exam: { available: true, near: false },
	proofs: 0,
	strengthen: strengthen.map((skill) => ({ ...skill, status: 'mastered', fragile: false }))
});

describe('the practice hub', () => {
	it('starts one session over the due skills', async () => {
		const screen = await render(Page, { data: data(3) } as never);
		const button = screen.getByRole('button', { name: 'Review now' });
		await expect.element(button).toBeEnabled();
		const form = button.element().closest('form');
		expect(form?.getAttribute('action')).toBe('/courses/c1/study?/start');
		expect(new FormData(form!).get('kind')).toBe('review-due');
	});

	it('cannot start while nothing is due, and says why', async () => {
		const screen = await render(Page, { data: data(0) } as never);
		const button = screen.getByRole('button', { name: 'Review now' });
		await expect.element(button).toBeDisabled();
		await expect.element(button).toHaveAccessibleDescription(/Nothing is due right now/);
	});

	it('offers exam mode and the proofs, the preparation for the exam across the course', async () => {
		const screen = await render(Page, { data: { ...data(0), proofs: 2 } } as never);
		const exam = screen.getByRole('button', { name: 'Start an exam set' });
		await expect.element(exam).toBeEnabled();
		expect(new FormData(exam.element().closest('form')!).get('kind')).toBe('exam');
		await expect
			.element(screen.getByRole('link', { name: 'Open the proofs' }))
			.toHaveAttribute('href', '/courses/c1/study/proof');
	});

	it('says so when the session was asked for after nothing was due any more', async () => {
		const screen = await render(Page, { data: { ...data(0), nothingDue: true } } as never);
		await expect.element(screen.getByText(/nothing left to review/)).toBeVisible();
	});

	it('leads from each done skill to its page, where its practice starts', async () => {
		const screen = await render(Page, {
			data: data(0, [{ id: 's1', name: 'Fractions' }])
		} as never);
		await expect
			.element(screen.getByRole('link', { name: /Fractions/ }))
			.toHaveAttribute('href', '/courses/c1/skills/s1');
	});
});
