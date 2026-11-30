import { render } from 'vitest-browser-svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CaptureView } from '#lib/handwriting/types.ts';
import type { CurrentTask } from '#lib/study/types.ts';
import PhotoFlow from './PhotoFlow.svelte';

const task = {
	item: { id: 'item-1', layout: { kind: 'math' } },
	promptHtml: null,
	gapParts: null,
	richText: {},
	position: 1,
	attempt: null
} as unknown as CurrentTask;

const cell = (text: string, uncertain: boolean, box = { x: 0.1, y: 0.2, w: 0.5, h: 0.1 }) => ({
	text,
	uncertain,
	page: 1,
	box
});

/** A reading with one part that the reader was not sure of. */
const read: CaptureView = {
	captureId: 'cap-1',
	sessionId: 'ses-1',
	itemId: 'item-1',
	status: 'done',
	pages: [{ page: 0, available: true }],
	attemptId: null,
	transcription: {
		schema_version: 1,
		kind: 'formula',
		legible: true,
		answer: cell('7', true),
		steps: [],
		matrix: [],
		gaps: {},
		code: null,
		regions: [{ path: 'answer', page: 1, box: { x: 0.1, y: 0.2, w: 0.5, h: 0.1 }, text: '7' }]
	}
};

const props = { courseId: 'course-1', sessionId: 'ses-1', task, last: false, lang: 'en' };

afterEach(() => vi.unstubAllGlobals());

describe('PhotoFlow', () => {
	it('asks for the camera on a phone and sends the chosen pages with the task', async () => {
		const requests: { url: string; body: FormData }[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn((url: string, init: RequestInit) => {
				requests.push({ url, body: init.body as FormData });
				return Promise.resolve(
					new Response(JSON.stringify({ ...read, status: 'pending', transcription: null }), {
						status: 201
					})
				);
			})
		);
		const screen = await render(PhotoFlow, { ...props, capture: null });
		const input = screen.getByLabelText(/Photos of your pages|Fotos deiner Seiten/).element();
		expect(input.getAttribute('capture')).toBe('environment');
		expect(input.getAttribute('accept')).toContain('image/jpeg');
		expect(input.hasAttribute('multiple')).toBe(true);

		const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		await screen
			.getByLabelText(/Photos of your pages|Fotos deiner Seiten/)
			.upload(new File([png], 'page.png', { type: 'image/png' }));
		await screen.getByRole('button', { name: /Read the photos|Fotos lesen/ }).click();

		await expect
			.element(screen.getByText(/Reading your handwriting|Deine Handschrift wird gelesen/))
			.toBeVisible();
		expect(requests[0]?.url).toBe('/courses/course-1/study/photo/upload');
		expect(requests[0]?.body.get('sessionId')).toBe('ses-1');
		expect(requests[0]?.body.get('itemId')).toBe('item-1');
		expect(requests[0]?.body.getAll('photo')).toHaveLength(1);
	});

	it('shows the photo beside the reading and frames the part that is not certain', async () => {
		const screen = await render(PhotoFlow, { ...props, capture: read });
		await expect.element(screen.getByRole('img', { name: /Page 1|Seite 1/ })).toBeVisible();
		await expect.element(screen.getByText(/Not certain: 1|Unsicher: 1/)).toBeVisible();
		// The frame is there from the start; the button makes it the one in focus.
		expect(document.querySelectorAll('.frame')).toHaveLength(1);
		expect(document.querySelector('.frame.active')).toBeNull();
		await screen.getByRole('button', { name: /Show on photo|Auf dem Foto zeigen/ }).click();
		expect(document.querySelector('.frame.active')).not.toBeNull();
		await expect
			.element(screen.getByRole('button', { name: /Show on photo|Auf dem Foto zeigen/ }))
			.toHaveAttribute('aria-pressed', 'true');
	});

	it('wants a confidence, then sends the text that stands in the input as the answer', async () => {
		const requests: { url: string; body: { confidence: number; answer: { latex: string } } }[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn((url: string, init: RequestInit) => {
				requests.push({ url, body: JSON.parse(init.body as string) as never });
				return Promise.resolve(
					new Response(JSON.stringify({ status: 'pending', attemptId: 'att-1' }), { status: 200 })
				);
			})
		);
		const screen = await render(PhotoFlow, { ...props, capture: read });
		const confirm = screen.getByRole('button', { name: /Confirm and check|Bestätigen und prüfen/ });
		// The reading is parsed in the browser; wait for the input before pressing.
		await expect.element(screen.getByRole('textbox').first()).toBeVisible();

		await confirm.click();
		expect(requests).toHaveLength(0);

		await screen.getByText(/Fairly sure|Ziemlich sicher/).click();
		await confirm.click();
		await expect.poll(() => requests.length).toBe(1);
		expect(requests[0]?.url).toBe('/courses/course-1/study/photo/cap-1/confirm');
		expect(requests[0]?.body.confidence).toBe(3);
		expect(requests[0]?.body.answer.latex).toBe('7');
	});

	it('offers to read again when the reading failed, and to take new photos', async () => {
		const screen = await render(PhotoFlow, {
			...props,
			capture: { ...read, status: 'failed', transcription: null }
		});
		await expect
			.element(screen.getByRole('button', { name: /Read again|Erneut lesen/ }))
			.toBeVisible();
		await screen.getByRole('button', { name: /Take new photos|Neue Fotos aufnehmen/ }).click();
		await expect
			.element(screen.getByLabelText(/Photos of your pages|Fotos deiner Seiten/))
			.toBeVisible();
	});
});
