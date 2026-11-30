import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import type { SafeHtml } from '#lib/safe-html.ts';
import type { VerdictView } from '#lib/study/types.ts';
import VerdictPanel from './VerdictPanel.svelte';

const html = (text: string) => `<p>${text}</p>` as SafeHtml;
const verdict = (patch: Partial<VerdictView> = {}): VerdictView => ({
	attemptId: 'a1',
	outcome: 'incorrect',
	source: 'cas',
	reason: null,
	firstErrorStep: 2,
	skipped: false,
	cases: null,
	confidence: 3,
	display: [
		{ kind: 'math', html: html('line one') },
		{ kind: 'math', html: html('line two') }
	],
	referenceHtml: html('the reference text'),
	xp: 0,
	explanation: null,
	...patch
});

describe('VerdictPanel', () => {
	it('names the outcome in words and the source of the verdict, with the focus on the verdict', async () => {
		const screen = await render(VerdictPanel, { verdict: verdict(), onnext: vi.fn() });
		const heading = screen.getByRole('heading', { level: 2, name: /Nicht richtig|Not correct/ });
		await expect.element(heading).toBeVisible();
		await expect.poll(() => document.activeElement?.tagName).toBe('H2');
		await expect
			.element(screen.getByText(/Computeralgebra|Computer algebra/).first())
			.toBeVisible();
		expect(
			screen.container.querySelector('section[data-outcome]')?.getAttribute('data-outcome')
		).toBe('incorrect');
	});

	it('marks the first wrong line in the learner’s own lines, by words and not by colour alone', async () => {
		const screen = await render(VerdictPanel, { verdict: verdict(), onnext: vi.fn() });
		await expect
			.element(screen.getByText(/Erste falsche Zeile: 2|First wrong line: 2/))
			.toBeVisible();
		expect(screen.getByText(/Erste falsche Zeile|First wrong line/).elements()).toHaveLength(1);
	});

	it('shows what Lean said about each step of a proof, and nothing when there are no steps', async () => {
		const screen = await render(VerdictPanel, {
			verdict: verdict({
				steps: [
					{ index: 1, quote: 'x is positive', status: 'verified' },
					{ index: 2, quote: 'so x is 3', status: 'gap' }
				]
			}),
			onnext: vi.fn()
		});
		await expect.element(screen.getByText('so x is 3')).toBeVisible();
		await expect.element(screen.getByText(/Schritt 2|Step 2/)).toBeVisible();
		await screen.unmount();
		const plain = await render(VerdictPanel, { verdict: verdict(), onnext: vi.fn() });
		expect(plain.getByText(/von Lean geprüfte|checked by Lean/i).elements()).toHaveLength(0);
	});

	it('keeps the reference solution collapsed until it is opened', async () => {
		const screen = await render(VerdictPanel, { verdict: verdict(), onnext: vi.fn() });
		await expect.element(screen.getByText('the reference text')).not.toBeVisible();
		await screen.getByText(/Musterlösung|Reference solution/).click();
		await expect.element(screen.getByText('the reference text')).toBeVisible();
	});

	it('shows the explanation slot only when an explanation is expected or there', async () => {
		const none = await render(VerdictPanel, { verdict: verdict(), onnext: vi.fn() });
		expect(none.getByText(/Erklärung|Explanation/).elements()).toHaveLength(0);
		await none.unmount();
		const pending = await render(VerdictPanel, {
			verdict: verdict({ explanation: { state: 'pending' } }),
			onnext: vi.fn()
		});
		await expect
			.element(pending.getByText(/Erklärung wird vorbereitet|explanation is being prepared/))
			.toBeVisible();
		// AI text is labelled as such, in words.
		await expect.element(pending.getByText(/Von KI geschrieben|Written by AI/)).toBeVisible();
		await pending.unmount();
		const ready = await render(VerdictPanel, {
			verdict: verdict({
				explanation: { state: 'ready', html: html('why it is wrong'), citations: [] }
			}),
			onnext: vi.fn()
		});
		await expect.element(ready.getByText('why it is wrong')).toBeVisible();
		await expect.element(ready.getByText(/Von KI geschrieben|Written by AI/)).toBeVisible();
	});

	it('says that a verdict that was not decided does not count, and has no wrong line', async () => {
		const screen = await render(VerdictPanel, {
			verdict: verdict({
				outcome: 'inconclusive',
				reason: 'timeout',
				firstErrorStep: null,
				display: null
			}),
			onnext: vi.fn()
		});
		await expect.element(screen.getByText(/zählt nicht|does not count/)).toBeVisible();
		await expect.element(screen.getByText(/zu lange|ran out of time/)).toBeVisible();
	});

	it('goes on with the action at the end, which finishes on the last task', async () => {
		const onnext = vi.fn();
		const screen = await render(VerdictPanel, { verdict: verdict(), last: true, onnext });
		await screen.getByRole('button', { name: /Abschließen|Finish/ }).click();
		expect(onnext).toHaveBeenCalledOnce();
	});
});
