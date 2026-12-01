import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import type { ReviewEntry } from '#lib/diagnose/types.ts';
import type { SafeHtml } from '#lib/safe-html.ts';
import DiagnoseReview from './DiagnoseReview.svelte';

const html = (text: string) => `<p>${text}</p>` as SafeHtml;
const entry = (patch: Partial<ReviewEntry> = {}): ReviewEntry => ({
	attemptId: 'a1',
	position: 1,
	skill: 'Matrices and linear systems',
	promptHtml: html('When is a square matrix invertible?'),
	skipped: false,
	display: [{ kind: 'text', text: 'A = A^T' }],
	outcome: 'incorrect',
	referenceHtml: html('Exactly when its determinant is not zero.'),
	...patch
});

describe('DiagnoseReview', () => {
	it('shows each answered question with the answer, the outcome and the open reference solution', async () => {
		const screen = await render(DiagnoseReview, {
			entries: [
				entry(),
				entry({
					attemptId: 'a2',
					position: 2,
					skill: 'Python functions',
					skipped: true,
					display: null,
					outcome: 'incorrect',
					referenceHtml: null
				})
			]
		});
		await expect
			.element(screen.getByRole('heading', { level: 2, name: /^(Question|Frage) 1/ }))
			.toBeVisible();
		await expect.element(screen.getByText('A = A^T')).toBeVisible();
		await expect.element(screen.getByText(/^(Nicht richtig|Not correct)$/)).toBeVisible();
		await expect
			.element(screen.getByText('Exactly when its determinant is not zero.'))
			.toBeVisible();
		await expect.element(screen.getByText(/^(Weiß ich nicht|I don't know)$/)).toBeVisible();
		await expect
			.element(screen.getByText(/keine Musterlösung|no reference solution/))
			.toBeVisible();
	});

	it('says that an answer is still being checked instead of naming an outcome', async () => {
		const screen = await render(DiagnoseReview, { entries: [entry({ outcome: null })] });
		await expect.element(screen.getByText(/Wird noch geprüft|Still being checked/)).toBeVisible();
	});
});
