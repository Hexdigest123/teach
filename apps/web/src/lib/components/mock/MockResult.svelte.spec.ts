import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import type { SafeHtml } from '#lib/safe-html.ts';
import MockResult from './MockResult.svelte';

const html = (text: string) => `<p>${text}</p>` as SafeHtml;

describe('MockResult', () => {
	it('shows the reference solution of a self-graded part before its points field', async () => {
		const screen = await render(MockResult, {
			data: {
				state: 'result',
				course: { id: 'c', title: 'Course', locale: 'en' },
				exam: { id: 'e', title: 'Exam', durationMinutes: 60, totalPoints: 4, partCount: 1 },
				parts: [
					{
						id: 'p1',
						ordinal: 1,
						points: 4,
						awarded: null,
						outcome: 'pending',
						source: null,
						grading: 'self',
						selfAssessable: true,
						selfPoints: null,
						promptHtml: html('Prove the claim.'),
						referenceHtml: html('The standard proof.')
					}
				],
				awarded: 0,
				total: 4,
				percent: 0,
				open: 1,
				final: false,
				predicted: {
					low: 0.4,
					high: 0.6,
					expected: 0.5,
					thinSkills: 0,
					skills: 1,
					calibrated: false
				},
				comparison: null
			} as never
		});
		const input = screen.getByRole('spinbutton').element();
		const card = input.closest('form')?.parentElement;
		const standard = [...(card?.querySelectorAll('p') ?? [])].find(
			(node) => node.textContent === 'The standard proof.'
		);
		expect(standard).toBeDefined();
		expect(
			standard!.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();
	});
});
