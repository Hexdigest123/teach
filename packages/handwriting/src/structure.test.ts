import type { HandwritingOutput, HandwritingPart } from '@teach/prompts';
import { describe, expect, it } from 'vitest';
import {
	canonicalLatex,
	draftOf,
	normaliseTranscription,
	transcriptionMd
} from './structure';
import { handwritingKindOf } from './kind';
import { outputFromDraft } from './stub';

const part = (text: string, extra: Partial<HandwritingPart> = {}): HandwritingPart => ({
	text,
	uncertain: false,
	page: 1,
	box: { x: 0.1, y: 0.1, w: 0.5, h: 0.1 },
	...extra
});
const empty: HandwritingOutput = {
	legible: true,
	final_answer: null,
	steps: [],
	matrix: [],
	gaps: [],
	code: null
};

describe('normaliseTranscription', () => {
	it('keeps the text exactly as read, a wrong answer included', () => {
		const result = normaliseTranscription(
			'formula',
			{ ...empty, final_answer: part('2\\cdot 7 = 15') },
			{ pageCount: 1 }
		);
		expect(result.answer?.text).toBe('2\\cdot 7 = 15');
		expect(result.regions).toEqual([]);
	});

	it('marks what the reader was unsure of and what cannot be trusted whatever it says', () => {
		const result = normaliseTranscription(
			'steps',
			{
				...empty,
				steps: [
					part('x+1=2'),
					part('x=\\square', { uncertain: false }),
					part('', { uncertain: false }),
					part('y=3', { uncertain: true, page: 2, box: { x: 0.2, y: 0.4, w: 0.3, h: 0.1 } })
				]
			},
			{ pageCount: 2 }
		);
		expect(result.regions.map((region) => region.path)).toEqual(['step:1', 'step:2', 'step:3']);
		expect(result.regions[2]).toMatchObject({ page: 2, box: { x: 0.2, y: 0.4, w: 0.3, h: 0.1 } });
	});

	it('puts a position that is not on the page into the picture, or drops it', () => {
		const result = normaliseTranscription(
			'formula',
			{
				...empty,
				final_answer: part('1', { uncertain: true, box: { x: 0.8, y: -1, w: 0.9, h: 3 } })
			},
			{ pageCount: 1 }
		);
		const box = result.answer!.box!;
		expect(box.x).toBe(0.8);
		expect(box.x + box.w).toBeLessThanOrEqual(1);
		expect(box.y).toBe(0);
		expect(box.y + box.h).toBeLessThanOrEqual(1);

		const elsewhere = normaliseTranscription(
			'formula',
			{ ...empty, final_answer: part('1', { page: 9 }) },
			{ pageCount: 2 }
		);
		expect(elsewhere.answer).toMatchObject({ page: 1, box: null });
	});

	it('fills a ragged matrix and lists every gap, so that a missing one is visible', () => {
		const matrix = normaliseTranscription(
			'matrix',
			{ ...empty, matrix: [[part('1'), part('2')], [part('3')]] },
			{ pageCount: 1 }
		);
		expect(matrix.matrix[1]).toHaveLength(2);
		expect(matrix.matrix[1]![1]).toMatchObject({ text: '', uncertain: true });
		expect(matrix.regions.map((region) => region.path)).toEqual(['cell:1:1']);

		const gaps = normaliseTranscription(
			'gaps',
			{
				...empty,
				gaps: [
					{ id: 'b', part: part('yes') },
					{ id: 'unknown', part: part('x') }
				]
			},
			{ pageCount: 1, gapIds: ['a', 'b'] }
		);
		expect(Object.keys(gaps.gaps)).toEqual(['a', 'b']);
		expect(gaps.gaps.a).toMatchObject({ text: '', uncertain: true });
		expect(gaps.gaps.b?.text).toBe('yes');
	});

	it('marks everything when nothing could be read', () => {
		const result = normaliseTranscription(
			'steps',
			{ ...empty, legible: false, steps: [part('x=1')] },
			{ pageCount: 1 }
		);
		expect(result.legible).toBe(false);
		expect(result.regions).toHaveLength(1);
	});

	it('keeps the indentation of code and takes the last step as the answer of a derivation', () => {
		const code = normaliseTranscription(
			'code',
			{ ...empty, code: part('def f(n):\n    return n  \n') },
			{ pageCount: 1 }
		);
		expect(code.code?.text).toBe('def f(n):\n    return n');
		const steps = normaliseTranscription(
			'steps',
			{ ...empty, steps: [part('a'), part('b')] },
			{ pageCount: 1 }
		);
		expect(steps.answer?.text).toBe('b');
	});
});

describe('the answer of a transcription', () => {
	it('is the draft that fills the answer input and the text kept for an appeal', () => {
		const matrix = normaliseTranscription(
			'matrix',
			outputFromDraft({
				kind: 'matrix',
				rows: [
					['1', '2'],
					['3', '4']
				]
			}),
			{ pageCount: 1 }
		);
		expect(draftOf(matrix)).toEqual({
			kind: 'matrix',
			rows: [
				['1', '2'],
				['3', '4']
			]
		});
		expect(transcriptionMd(matrix)).toBe('$\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}$');
		const steps = normaliseTranscription(
			'steps',
			outputFromDraft({ kind: 'steps', lines: ['a=b', 'b=c'] }),
			{ pageCount: 1 }
		);
		expect(transcriptionMd(steps)).toBe('$a=b$\n\n$b=c$');
	});

	it('reads a photo only for the inputs that can be written by hand', () => {
		expect(handwritingKindOf({ kind: 'math' })).toBe('formula');
		expect(handwritingKindOf({ kind: 'choice' })).toBeNull();
		expect(handwritingKindOf({ kind: 'ordering' })).toBeNull();
		expect(handwritingKindOf({ kind: 'gaps', gaps: [{}, {}] })).toBe('gaps');
		expect(handwritingKindOf({ kind: 'gaps', gaps: [{ options: ['a', 'b'] }] })).toBeNull();
	});

	it('compares formulas without the habits of writing them', () => {
		expect(canonicalLatex('\\left( \\dfrac{1}{2} \\right)')).toBe(canonicalLatex('(\\frac{1}{2})'));
		expect(canonicalLatex('x^{2}')).not.toBe(canonicalLatex('x^{3}'));
	});
});
