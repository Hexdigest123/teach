import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { clientItemFields, toClientItem, type Json, type ServerItem } from './item';
import { answerTypes, itemSources, itemStatuses, type AnswerType } from './learning';

/** Every piece of key material carries this prefix, so one search finds a leak anywhere. */
const SENTINEL = 'KEYMATERIAL';

const word = fc.stringMatching(/^[a-z]{1,8}$/);
const json = fc.jsonValue() as fc.Arbitrary<Json>;

/** Key material: a random JSON tree with a sentinel at an unpredictable depth. */
function keyed(label: string): fc.Arbitrary<{ schema_version: number; [k: string]: unknown }> {
	return fc.tuple(fc.jsonValue(), fc.nat(3), word).map(([noise, depth, name]) => {
		let value: unknown = `${SENTINEL}-${label}-${name}`;
		for (let level = 0; level < depth; level++)
			value = level % 2 ? [noise, value] : { noise, value };
		return { schema_version: 1, [`${SENTINEL}_${label}_key`]: value, noise };
	});
}

/** Options as an author might store them: with a correctness flag and an explanation. */
const option = fc.record({ id: word, text_md: word, label: word }).map((o) => ({
	...o,
	correct: true,
	explanation_md: `${SENTINEL}-option-${o.id}`
}));

const serverItem: fc.Arbitrary<ServerItem> = fc
	.record({
		answerType: fc.constantFrom<AnswerType>(...answerTypes),
		id: fc.uuid(),
		courseId: fc.uuid(),
		templateId: fc.uuid(),
		variantKey: word,
		promptMd: word,
		expectedSeconds: fc.integer({ min: 1, max: 3600 }),
		options: fc.array(option, { maxLength: 4 }),
		pieces: fc.array(option, { maxLength: 4 }),
		gapOptions: fc.array(option, { maxLength: 3 }),
		multiple: fc.boolean(),
		rows: fc.option(fc.integer({ min: 1, max: 6 })),
		cols: fc.option(fc.integer({ min: 1, max: 6 })),
		visible: fc.array(fc.record({ input: json, output: json }), {
			maxLength: 2
		}),
		expected: fc.option(keyed('expected'), { nil: null }),
		checker: keyed('checker'),
		hints: fc.option(keyed('hints'), { nil: null }),
		params: keyed('params'),
		hidden: fc.array(keyed('hidden'), { maxLength: 3 }),
		solution: fc.option(
			word.map((w) => `${SENTINEL}-solution-${w}`),
			{ nil: null }
		),
		source: fc.constantFrom(...itemSources),
		status: fc.constantFrom(...itemStatuses),
		skillIds: fc.array(fc.uuid(), { maxLength: 3 })
	})
	.map((generated): ServerItem => {
		const leaky = `${SENTINEL}-extra`;
		return {
			visibility: 'server',
			id: generated.id,
			courseId: generated.courseId,
			templateId: generated.templateId,
			variantKey: generated.variantKey,
			answerType: generated.answerType,
			promptMd: generated.promptMd,
			choices: {
				schema_version: 1,
				multiple: generated.multiple,
				options: generated.options,
				pieces: generated.pieces,
				gaps: [
					{ id: 'g1', options: generated.gapOptions, answer: leaky },
					{ id: 'g2', solution: leaky }
				],
				rows: generated.rows ?? undefined,
				cols: generated.cols ?? undefined,
				correct_ids: [leaky]
			},
			tests: {
				schema_version: 1,
				language: 'python',
				entry_points: ['solve'],
				starter_code: 'def solve(x):\n    pass\n',
				visible: generated.visible.map((test) => ({ ...test, expected_hash: leaky })),
				hidden: generated.hidden,
				reference_implementation: leaky
			},
			key: {
				expected: generated.expected,
				checkerSpec: generated.checker,
				hints: generated.hints,
				referenceSolutionMd: generated.solution,
				params: generated.params,
				hiddenTests: generated.hidden
			},
			source: generated.source,
			sourceTaskId: null,
			heldout: false,
			status: generated.status,
			expectedSeconds: generated.expectedSeconds,
			skillIds: generated.skillIds
		};
	});

describe('toClientItem', () => {
	it('keeps no key material in any item payload before a verdict exists', () => {
		fc.assert(
			fc.property(serverItem, (item) => {
				// The sentinels really are in the server item, so a pass cannot mean "nothing to find".
				expect(JSON.stringify(item)).toContain(SENTINEL);
				const serialised = JSON.stringify(toClientItem(item));
				expect(serialised).not.toContain(SENTINEL);
			}),
			{ numRuns: 500 }
		);
	});

	it('keeps none of it after a round trip through JSON either, as the browser receives it', () => {
		fc.assert(
			fc.property(serverItem, (item) => {
				const received = JSON.parse(JSON.stringify(toClientItem(item))) as Record<string, unknown>;
				expect(Object.keys(received).sort()).toEqual([...clientItemFields].sort());
			})
		);
	});

	it('names every field it exposes: nothing is copied from the server item by default', () => {
		// A field added to the server item, now or later, is not in the client item.
		fc.assert(
			fc.property(serverItem, (item) => {
				const widened = { ...item, solverCode: `${SENTINEL}-solver`, anything: { deep: SENTINEL } };
				const client = toClientItem(widened as ServerItem);
				expect(Object.keys(client).sort()).toEqual([...clientItemFields].sort());
				expect(JSON.stringify(client)).not.toContain(SENTINEL);
			})
		);
	});

	it('shows what the answer input needs, and only that', () => {
		const base = fc.sample(serverItem, 1)[0]!;
		const pick = (answerType: AnswerType): ServerItem => ({
			...base,
			answerType,
			choices: {
				schema_version: 1,
				multiple: true,
				options: [{ id: 'a', text_md: 'one', correct: true }],
				pieces: [{ id: 'p', text_md: 'step', position: 2 }],
				gaps: [{ id: 'g', options: [{ id: 'x', text_md: 'two', correct: false }], answer: 'x' }],
				rows: 2,
				cols: 3
			},
			tests: {
				schema_version: 1,
				entry_points: ['f'],
				starter_code: 'pass',
				visible: [{ name: 'small', input: [1], output: 2, secret: 1 }],
				hidden: [{ input: [9], output: 99 }]
			}
		});
		expect(toClientItem(pick('choice')).layout).toEqual({
			kind: 'choice',
			multiple: true,
			options: [{ id: 'a', textMd: 'one' }]
		});
		expect(toClientItem(pick('ordering')).layout).toEqual({
			kind: 'ordering',
			pieces: [{ id: 'p', textMd: 'step' }]
		});
		expect(toClientItem(pick('gaps')).layout).toEqual({
			kind: 'gaps',
			gaps: [{ id: 'g', options: [{ id: 'x', textMd: 'two' }] }]
		});
		expect(toClientItem(pick('matrix')).layout).toEqual({ kind: 'matrix', rows: 2, cols: 3 });
		expect(toClientItem(pick('code')).layout).toEqual({
			kind: 'code',
			language: 'python',
			entryPoints: ['f'],
			starterCode: 'pass',
			visibleTests: [{ name: 'small', input: [1], output: 2 }]
		});
		expect(toClientItem(pick('math')).layout).toEqual({ kind: 'math' });
	});

	it('reports how many hint rungs exist, not what they say', () => {
		const item = fc.sample(serverItem, 1)[0]!;
		const withHints = {
			...item,
			key: { ...item.key, hints: { schema_version: 1, rungs: ['a', 'b', 'c', 'd', 'e'] } }
		};
		expect(toClientItem(withHints).hintCount).toBe(3);
		expect(toClientItem({ ...item, key: { ...item.key, hints: null } }).hintCount).toBe(0);
	});

	it('drops malformed layout data instead of passing it on', () => {
		const item = fc.sample(serverItem, 1)[0]!;
		const broken = {
			...item,
			answerType: 'choice' as const,
			choices: {
				schema_version: 1,
				options: [{ id: 1, text_md: 'x' }, 'y', null, { id: 'ok', text_md: 'fine' }]
			}
		};
		expect(toClientItem(broken as unknown as ServerItem).layout).toEqual({
			kind: 'choice',
			multiple: false,
			options: [{ id: 'ok', textMd: 'fine' }]
		});
	});
});
