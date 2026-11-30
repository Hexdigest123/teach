import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decideGate, goldenLabels, goldenSetSchema, summarize } from './golden';

describe('golden/example.json', () => {
	const set = goldenSetSchema.parse(
		JSON.parse(readFileSync(new URL('../golden/example.json', import.meta.url), 'utf8'))
	);

	it('follows the format, uses every kind and names only known statements', () => {
		const ids = new Set(set.statements.map((s) => s.id));
		expect(set.cases.every((c) => ids.has(c.statementId))).toBe(true);
		expect(new Set(set.cases.map((c) => c.label))).toEqual(new Set(goldenLabels));
	});

	it('is too small to open the gate, whatever the pipeline said', () => {
		const report = summarize(
			set.cases,
			set.cases.map((c) => ({
				outcome: c.label.startsWith('correct') ? ('correct' as const) : ('incorrect' as const),
				reason: '',
				firstErrorStep: null
			})),
			'lean'
		);
		expect(decideGate(report).reasons).toContain('too_few_cases');
	});
});
