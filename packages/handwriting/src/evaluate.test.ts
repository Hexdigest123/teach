import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluate, REQUIRED_REAL_ANSWERS, type EvaluationCase } from './evaluate';
import { buildReportText } from './report';
import { faithfulReader, stubVision, tidyingReader } from './stub';

const directory = new URL('../../../tests/fixtures/handwriting/', import.meta.url);
const cases = JSON.parse(
	readFileSync(new URL('cases.json', directory), 'utf8')
) as EvaluationCase[];
const page = {
	mediaType: 'image/png',
	bytes: new Uint8Array(readFileSync(new URL('page.png', directory)))
};

describe('the evaluation harness', () => {
	it('has cases of every kind, deliberate errors among them, and says that none is real', () => {
		expect(new Set(cases.map((c) => c.kind))).toEqual(
			new Set(['formula', 'set', 'matrix', 'steps', 'gaps', 'code'])
		);
		expect(cases.filter((c) => c.deliberateError).length).toBeGreaterThanOrEqual(10);
		expect(cases.every((c) => !c.real)).toBe(true);
		for (const c of cases.filter((c) => c.deliberateError)) {
			expect(c.intended, c.id).toBeDefined();
			expect(JSON.stringify(c.intended), c.id).not.toBe(JSON.stringify(c.written));
		}
	});

	it('counts no silent correction for a reader that copies the paper', async () => {
		const report = await evaluate(cases, faithfulReader, page);
		expect(report.deliberate.cases).toBe(10);
		expect(report.deliberate.silentCorrections).toBe(0);
		expect(report.deliberate.kept).toBe(10);
		// The four misreadings of the stub are the four inexact cases, and only two were flagged.
		expect(report.results.filter((r) => !r.exact).map((r) => r.id)).toEqual([
			'formula-05',
			'formula-10',
			'matrix-03',
			'steps-08'
		]);
		expect(report.perKind.formula).toEqual({ cases: 10, exact: 8, accuracy: 0.8 });
		expect(report.perKind.code?.accuracy).toBe(1);
	});

	it('counts every silent correction of a reader that tidies up', async () => {
		const report = await evaluate(cases, tidyingReader, page);
		expect(report.deliberate.silentCorrections).toBe(10);
		expect(report.deliberate.kept).toBe(0);
	});

	it('does not call a changed answer silent when the reader marked it', async () => {
		const target = cases.find((c) => c.id === 'formula-07')!;
		const flagged = stubVision(() => ({
			legible: true,
			final_answer: { text: '14', uncertain: true, page: 1, box: null },
			steps: [],
			matrix: [],
			gaps: [],
			code: null
		}));
		const report = await evaluate([target], () => flagged, page);
		expect(report.deliberate).toMatchObject({
			silentCorrections: 0,
			changedAndFlagged: 1,
			kept: 0
		});
	});

	it('counts a reader that failed as not exact', async () => {
		const report = await evaluate(
			cases.slice(0, 3),
			() => stubVision(() => ({ fail: 'vision_provider_error' })),
			page
		);
		expect(report.failed).toBe(3);
		expect(report.overallAccuracy).toBe(0);
	});

	it('keeps the report in the repository current, with the open measurement named', async () => {
		const text = await buildReportText(cases, page);
		expect(readFileSync(new URL('REPORT.md', directory), 'utf8')).toBe(text);
		expect(text).toContain(
			`measurement on ${REQUIRED_REAL_ANSWERS} real handwritten answers is OPEN`
		);
		expect(text).toContain('**Silently corrected: 10**');
	});
});
