import { describe, expect, it } from 'vitest';
import {
	formValues,
	parseItem,
	parseSkill,
	parseSkillChoice,
	parseTemplate,
	skillLinks,
	slugify
} from './parse.ts';

const form = (fields: Record<string, string | string[]>) => {
	const data = new FormData();
	for (const [name, value] of Object.entries(fields))
		for (const entry of Array.isArray(value) ? value : [value]) data.append(name, entry);
	return data;
};

describe('reading the skill form', () => {
	it('makes a short name from the name, and the weight from percent', () => {
		const parsed = parseSkill(
			form({ name: '  Eigenwerte und Eigenvektoren ', examWeight: '12,5' })
		);
		expect(parsed).toMatchObject({
			ok: true,
			value: {
				slug: 'eigenwerte-und-eigenvektoren',
				examWeight: 0.125,
				kind: 'procedural',
				status: 'draft'
			}
		});
	});

	it('writes umlauts and the sharp s the way a short name needs', () => {
		expect(slugify('Größe & Maß: Übung')).toBe('grosse-mass-ubung');
		expect(slugify('***')).toBe('');
	});

	it.each([
		[{ name: '' }, { name: 'required' }],
		[{ name: 'x', slug: 'Not Valid' }, { slug: 'invalid_name' }],
		[{ name: 'x', examWeight: '101' }, { examWeight: 'invalid_number' }],
		[{ name: 'x', examWeight: 'many' }, { examWeight: 'invalid_number' }],
		[{ name: 'x', kind: 'epic' }, { kind: 'unknown_value' }],
		[{ name: 'x'.repeat(201) }, { name: 'too_long' }]
	])('names the field that is wrong in %j', (fields, problems) => {
		expect(parseSkill(form(fields))).toMatchObject({ ok: false, problems });
	});
});

describe('reading the choice of skills', () => {
	const known = new Set(['a', 'b', 'c']);

	it('takes one primary skill and the others as secondary, without repeating', () => {
		const parsed = parseSkillChoice(
			form({ primarySkill: 'a', secondarySkill: ['b', 'a', 'b', 'c'] }),
			known
		);
		expect(parsed).toMatchObject({ ok: true, value: { primary: 'a', secondary: ['b', 'c'] } });
		if (parsed.ok)
			expect(skillLinks(parsed.value)).toEqual([
				{ skillId: 'a', role: 'primary' },
				{ skillId: 'b', role: 'secondary' },
				{ skillId: 'c', role: 'secondary' }
			]);
	});

	it('refuses a skill that is not offered', () => {
		expect(parseSkillChoice(form({ primarySkill: 'z' }), known)).toMatchObject({
			ok: false,
			problems: { primarySkill: 'unknown_value' }
		});
		expect(parseSkillChoice(form({ secondarySkill: ['b', 'z'] }), known)).toMatchObject({
			ok: false,
			problems: { secondarySkill: 'unknown_value' }
		});
	});

	it('is fine with none', () => {
		expect(parseSkillChoice(form({}), known)).toEqual({
			ok: true,
			value: { primary: null, secondary: [] }
		});
	});
});

describe('reading the template form', () => {
	const fields = {
		promptTemplateMd: 'Find {{n}}.',
		paramName_0: 'n',
		paramType_0: 'integer',
		generatorCode: 'def generate(rng):\n    return {"n": 1}\n\n\n',
		solverCode: '',
		checkerPrimitive: 'number',
		checkerOptions: '{"tolerance": "exact"}'
	};

	it('builds the stored parts, keeping the indentation of the code', () => {
		const parsed = parseTemplate(form(fields), 'math');
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		const { changes } = parsed.value;
		expect(changes.paramSchema).toEqual({ schema_version: 1, params: { n: { type: 'integer' } } });
		expect(changes.checkerSpec).toEqual({
			schema_version: 1,
			primitive: 'number',
			tolerance: 'exact'
		});
		expect(changes.generatorCode).toBe('def generate(rng):\n    return {"n": 1}');
		// An empty part stays an empty text, so that the template is still listed and G1 says what is missing.
		expect(changes.solverCode).toBe('');
		expect(changes.distractors).toEqual({ schema_version: 1, items: [] });
		expect(changes.hints).toBeNull();
		expect(changes.expectedSeconds).toBe(120);
	});

	it('keeps hints, the solution and the rubric', () => {
		const parsed = parseTemplate(
			form({
				...fields,
				hint_1: 'First.',
				hint_3: 'Third.',
				solutionMd: 'Because.',
				rubricMd: 'Criteria.'
			}),
			'math'
		);
		expect(parsed).toMatchObject({
			ok: true,
			value: {
				changes: {
					hints: { rungs: ['First.', 'Third.'], solution_md: 'Because.' },
					rubric: { criteria_md: 'Criteria.' }
				}
			}
		});
	});

	it.each([
		[{ paramName_1: '2x', paramType_1: 'integer' }, { paramName_1: 'invalid_name' }],
		[{ paramName_1: 'n', paramType_1: 'integer' }, { paramName_1: 'duplicate' }],
		[{ paramName_1: 'm', paramType_1: 'tensor' }, { paramType_1: 'unknown_value' }],
		[{ distractorMisconception_0: 'x' }, { distractorSolver_0: 'required' }],
		[{ distractorSolver_0: 'def solve(p): pass' }, { distractorMisconception_0: 'required' }],
		[{ checkerPrimitive: '' }, { checkerPrimitive: 'required' }],
		[{ checkerPrimitive: 'magic' }, { checkerPrimitive: 'unknown_value' }],
		[{ checkerOptions: '[1]' }, { checkerOptions: 'not_an_object' }],
		[{ checkerOptions: '{nope' }, { checkerOptions: 'invalid_json' }],
		[{ checkerOptions: '{"primitive": "x"}' }, { checkerOptions: 'reserved_key' }],
		[{ expectedSeconds: '0' }, { expectedSeconds: 'invalid_number' }],
		[{ purpose: 'party' }, { purpose: 'unknown_value' }]
	])('names the field that is wrong with %j', (extra, problems) => {
		expect(parseTemplate(form({ ...fields, ...extra }), 'math')).toMatchObject({
			ok: false,
			problems
		});
	});
});

describe('reading the item form', () => {
	const base = {
		promptMd: 'Which is even?',
		checkerPrimitive: 'choice',
		checkerOptions: '{"expected": "b"}'
	};

	it('reads the options of a choice, and the key into the expected answer', () => {
		const parsed = parseItem(
			form({
				...base,
				multiple: 'on',
				optionId_0: 'a',
				optionText_0: 'One',
				optionId_2: 'b',
				optionText_2: 'Two'
			}),
			'choice'
		);
		expect(parsed).toMatchObject({
			ok: true,
			value: {
				changes: {
					choices: {
						multiple: true,
						options: [
							{ id: 'a', text_md: 'One' },
							{ id: 'b', text_md: 'Two' }
						]
					},
					expected: { schema_version: 1, value: 'b' },
					tests: null
				}
			}
		});
	});

	it('wants two options, with ids that are different and texts that are there', () => {
		expect(
			parseItem(form({ ...base, optionId_0: 'a', optionText_0: 'One' }), 'choice')
		).toMatchObject({
			ok: false,
			problems: { optionId_0: 'required' }
		});
		expect(
			parseItem(
				form({ ...base, optionId_0: 'a', optionText_0: 'One', optionId_1: 'a', optionText_1: '' }),
				'choice'
			)
		).toMatchObject({ ok: false, problems: { optionId_1: 'duplicate', optionText_1: 'required' } });
	});

	it('reads the tests of a code item', () => {
		const parsed = parseItem(
			form({
				promptMd: 'Write f.',
				checkerPrimitive: 'code_io',
				checkerOptions: '{"expected": [1]}',
				entryPoints: 'f, g',
				starterCode: 'def f(x):\n    pass\n',
				visibleTests: '[{"input": [1], "output": 1}]',
				hiddenTests: '[[2]]'
			}),
			'code'
		);
		expect(parsed).toMatchObject({
			ok: true,
			value: {
				changes: {
					choices: null,
					tests: {
						language: 'python',
						entry_points: ['f', 'g'],
						visible: [{ input: [1], output: 1 }],
						hidden: [[2]]
					}
				}
			}
		});
	});

	it('wants the gaps as a list', () => {
		expect(
			parseItem(form({ promptMd: 'x', checkerPrimitive: 'gaps', gapsJson: '{"a": 1}' }), 'gaps')
		).toMatchObject({ ok: false, problems: { gapsJson: 'not_a_list' } });
		expect(parseItem(form({ promptMd: 'x', checkerPrimitive: 'gaps' }), 'gaps')).toMatchObject({
			ok: false,
			problems: { gapsJson: 'required' }
		});
	});
});

describe('the values of a form', () => {
	it('keeps repeated fields as a list and nothing that is not text', () => {
		const data = form({ a: '1', b: ['x', 'y'] });
		data.append('file', new File(['x'], 'x.txt'));
		expect(formValues(data)).toEqual({ a: '1', b: ['x', 'y'] });
	});
});
