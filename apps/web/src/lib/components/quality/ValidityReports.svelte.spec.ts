import {
	bandCalibration,
	edgeValidity,
	inferenceAccuracy,
	learningCurves,
	masteryEquity,
	recallCalibration
} from '@teach/core';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import type { ValidityReport } from '#lib/quality/types.ts';
import ValidityReports from './ValidityReports.svelte';

const repeat = <T>(count: number, make: (n: number) => T): T[] =>
	Array.from({ length: count }, (_, n) => make(n));

const curve = (skillId: string, errors: number[]) =>
	errors.flatMap((wrong, index) =>
		repeat(10, (n) => ({ skillId, opportunity: index + 1, error: n < wrong }))
	);

const report: ValidityReport = {
	minimum: 5,
	learners: 30,
	equity: masteryEquity([
		{ skillId: 's', pace: 3, diagnosis: 'probed_known', later: { answers: 10, hits: 9 } },
		{ skillId: 's', pace: 5, diagnosis: 'not_probed', later: { answers: 10, hits: 8 } },
		{ skillId: 's', pace: 9, diagnosis: null, later: { answers: 10, hits: 5 } }
	]),
	curves: learningCurves(
		[...curve('a', [7, 5, 3, 2]), ...curve('b', [4, 4, 5, 4])],
		['a', 'b']
	).map((row) => ({ ...row, name: row.skillId === 'a' ? 'Eigenvalues' : 'Bayes rule' })),
	edges: edgeValidity(
		[{ from: 'a', to: 'b' }],
		[
			...repeat(10, (n) => ({ from: 'a', to: 'b', prerequisiteKnown: true, failed: n < 3 })),
			...repeat(10, (n) => ({ from: 'a', to: 'b', prerequisiteKnown: false, failed: n < 3 }))
		]
	).map((row) => ({ ...row, fromName: 'Eigenvalues', toName: 'Bayes rule' })),
	inferences: inferenceAccuracy([]),
	recall: recallCalibration(
		repeat(12, (n) => ({ stabilityBefore: 5, elapsedDays: 5, grade: n < 7 ? 3 : 1 }))
	),
	band: bandCalibration([])
};

describe('the validity reports', () => {
	it('flag what the editors should look at and show the empty states', async () => {
		const screen = await render(ValidityReports, { report });
		await expect.element(screen.getByRole('heading', { name: 'Mastery equity' })).toBeVisible();
		await expect.element(screen.getByText('Gap of 40 points')).toBeVisible();
		await expect.element(screen.getByText('Does not fall: split or merge?')).toBeVisible();
		await expect.element(screen.getByText('No predictive value: remove?')).toBeVisible();
		await expect.element(screen.getByText('Off by -31.7 points')).toBeVisible();
		await expect.element(screen.getByText('No validation probes')).toBeVisible();
		await expect.element(screen.getByText('No graded mock sitting')).toBeVisible();
	});
});
