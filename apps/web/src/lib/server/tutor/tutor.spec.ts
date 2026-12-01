import type { ServerItem } from '@teach/core';
import { tutorMessages } from '@teach/prompts';
import { describe, expect, it } from 'vitest';
import {
	authoredHintsOf,
	firstStepOf,
	firstWrongStepOf,
	intermediateResultsOf,
	shortResultsOf,
	statesResult,
	normalised,
	secretsOf,
	tutorContext
} from './context.ts';
import { guardStream, holdBackFor, leaks } from './guard.ts';

const item = (
	overrides: Partial<ServerItem['key']> = {},
	promptMd = 'Compute $3 \\cdot 4 - 5$.'
): ServerItem => ({
	visibility: 'server',
	id: 'item',
	courseId: 'course',
	templateId: 'template',
	variantKey: 'v',
	answerType: 'math',
	promptMd,
	choices: null,
	tests: null,
	key: {
		expected: null,
		checkerSpec: { schema_version: 1, primitive: 'number', expected: 7 },
		hints: {
			schema_version: 1,
			rungs: [
				{ rung: 1, text_md: 'What comes first in an expression?' },
				{ rung: 2, text_md: 'Use the order of operations.' },
				{ rung: 3, text_md: 'Work out the product first.' }
			]
		},
		referenceSolutionMd: 'Multiplication comes first.\n\n$3 \\cdot 4 = 12$.\n\n$12 - 5 = 7$.',
		params: { schema_version: 1 },
		hiddenTests: [],
		...overrides
	},
	source: 'manual',
	sourceTaskId: null,
	heldout: false,
	status: 'active',
	expectedSeconds: 30,
	skillIds: []
});

async function* chunks(...parts: string[]) {
	await Promise.resolve();
	for (const part of parts) yield part;
}

async function collect(stream: AsyncGenerator<string>): Promise<string> {
	let text = '';
	for await (const part of stream) text += part;
	return text;
}

describe('what the tutor may know at each rung', () => {
	const key = {
		solution: 'Multiplication comes first.\n\n$3 \\cdot 4 = 12$.\n\n$12 - 5 = 7$.',
		first: 'Multiplication comes first.'
	};

	it('has the task and nothing of the key at rung 0', () => {
		const context = tutorContext(item(), 0);
		expect(context.authoredHints).toEqual([]);
		expect(context.firstStepMd).toBeNull();
		expect(context.solutionMd).toBeNull();
		expect(JSON.stringify(context)).not.toContain('12 - 5');
	});

	it('adds the hints of the author one rung at a time', () => {
		expect(tutorContext(item(), 1).authoredHints).toEqual(['What comes first in an expression?']);
		expect(tutorContext(item(), 2).authoredHints).toHaveLength(2);
		expect(tutorContext(item(), 2).firstStepMd).toBeNull();
	});

	it('gives the first step from rung 3 and the solution only at rung 4', () => {
		const three = tutorContext(item(), 3);
		expect(three.firstStepMd).toBe(key.first);
		expect(three.solutionMd).toBeNull();
		expect(JSON.stringify(three)).not.toContain('12 - 5');
		const four = tutorContext(item(), 4);
		expect(four.solutionMd).toBe(key.solution);
		expect(four.secrets).toEqual([]);
	});

	it('gives no first step when the solution is one sentence, which would be its end', () => {
		const single = item({ referenceSolutionMd: 'The result is $3 \\cdot 4 - 5 = 7$.' });
		expect(tutorContext(single, 3).firstStepMd).toBeNull();
		expect(firstStepOf('One step.')).toBeNull();
		expect(firstStepOf(null)).toBeNull();
	});

	it('does not offer a first step that contains the final answer', () => {
		const leaky = item({ referenceSolutionMd: 'The answer is $7$.\n\nBecause $12 - 5 = 7$.' });
		expect(tutorContext(leaky, 3).firstStepMd).toBeNull();
	});

	it('reads only well-formed hints of the rungs 1 to 3', () => {
		const odd = item({
			hints: {
				schema_version: 1,
				rungs: [{ rung: 4, text_md: 'x' }, { rung: 1 }, 42, { rung: 2, text_md: '  ok  ' }]
			}
		});
		expect(authoredHintsOf(odd.key)).toEqual([{ rung: 2, textMd: 'ok' }]);
		expect(authoredHintsOf({ ...odd.key, hints: null })).toEqual([]);
	});

	it('reads the older plain strings too, the position giving the rung (T4)', () => {
		const legacy = item({
			hints: {
				schema_version: 1,
				rungs: ['  Look at the operations.', 'Order of operations.', '', 'x']
			}
		});
		expect(authoredHintsOf(legacy.key)).toEqual([
			{ rung: 1, textMd: 'Look at the operations.' },
			{ rung: 2, textMd: 'Order of operations.' }
		]);
		expect(tutorContext(legacy, 1).authoredHints).toEqual(['Look at the operations.']);
		const mixed = item({
			hints: { schema_version: 1, rungs: [{ rung: 2, text_md: 'Method.' }, 'Concept.'] }
		});
		expect(tutorContext(mixed, 3).authoredHints).toEqual(['Method.']);
	});
});

describe('the answer the tutor must not state', () => {
	it('is the end of the reference solution and the expected value', () => {
		expect(secretsOf(item())).toEqual(expect.arrayContaining(['7']));
	});

	it('is the correct option of a choice', () => {
		const choice = {
			...item({
				checkerSpec: { schema_version: 1, primitive: 'choice', expected: ['b'] },
				referenceSolutionMd: null
			}),
			choices: {
				schema_version: 1,
				options: [
					{ id: 'a', text_md: 'It is linear' },
					{ id: 'b', text_md: 'It is quadratic' }
				]
			}
		} as ServerItem;
		expect(secretsOf(choice)).toEqual(['It is quadratic']);
	});

	it('is compared in a form that ignores spacing and fractions written with TeX', () => {
		expect(normalised('\\frac{11}{12}')).toBe(normalised('11 / 12'));
		expect(leaks('So the result is $\\frac{11}{12}$.', ['11/12'], 'Add the fractions.')).toBe(true);
		expect(leaks('Add the fractions step by step.', ['11/12'], 'Add the fractions.')).toBe(false);
	});

	it('does not take a digit of the task for a leak, but a digit alone for one', () => {
		expect(leaks('Start with 3 times 4.', ['7'], 'Compute $3 \\cdot 4 - 5$.')).toBe(false);
		expect(leaks('The result is 7.', ['7'], 'Compute $3 \\cdot 4 - 5$.')).toBe(true);
		expect(leaks('The result is 17.', ['7'], 'Compute $3 \\cdot 4 - 5$.')).toBe(false);
	});
});

describe('the intermediate results the rung does not give (T6)', () => {
	const steps = item({
		referenceSolutionMd:
			'Multiply first.\n\n$3 \\cdot 4 = 12$.\n\n$12 - 5 = 7$, so the result is 7.',
		hints: null
	});

	it('are what stands after each equals sign, without single characters or cut brackets', () => {
		expect(intermediateResultsOf('$a = \\frac{3}{4} = 0.75$, and $b = (1, 2)$.')).toEqual([
			'\\frac{3}{4}',
			'0.75'
		]);
		expect(intermediateResultsOf('$x = 3$ und weiter')).toEqual([]);
		expect(intermediateResultsOf(null)).toEqual([]);
	});

	it('are held back below rung 3, given with the first step that holds them, and free at rung 4', () => {
		const one = tutorContext(steps, 1);
		expect(one.secrets).toEqual(expect.arrayContaining(['7', '12']));
		expect(leaks('First you get 12.', one.secrets, one.taskMd)).toBe(true);
		const withStep = item({
			referenceSolutionMd: '$3 \\cdot 4 = 12$.\n\n$12 - 5 = 7$.',
			hints: null
		});
		const three = tutorContext(withStep, 3);
		expect(three.firstStepMd).toBe('$3 \\cdot 4 = 12$.');
		expect(three.secrets).not.toContain('12');
		expect(leaks('First you get 12.', three.secrets, three.taskMd)).toBe(false);
		expect(tutorContext(steps, 4).secrets).toEqual([]);
	});

	it('do not count when the task or a given hint already states them', () => {
		const stated = item(
			{ referenceSolutionMd: 'Use $n = 20$.\n\n$20 \\cdot 3 = 60$.', hints: null },
			'With $n = 20$ items of 3 each, how many?'
		);
		expect(tutorContext(stated, 1).secrets).not.toContain('20');
		expect(tutorContext(stated, 1).secrets).toContain('60');
	});
});

describe('intermediate results of one character', () => {
	it('are what stands alone after an equals sign', () => {
		expect(shortResultsOf('$3 \\cdot 4 = 12$, $12 - 5 = 7$, so $x = 7$ and $y = b$.')).toEqual([
			'7',
			'b'
		]);
		expect(shortResultsOf(null)).toEqual([]);
	});

	it('are stated only as an assignment or a result, not wherever the character stands', () => {
		expect(statesResult('So $x = 7$.', '7')).toBe(true);
		expect(statesResult('The difference is 7.', '7')).toBe(true);
		expect(statesResult('That gives 7 in the end.', '7')).toBe(true);
		expect(statesResult('Das ergibt 7.', '7')).toBe(true);
		expect(statesResult('$x \\approx 7$', '7')).toBe(true);
		expect(statesResult('Add 7 to both sides.', '7')).toBe(false);
		expect(statesResult('It is 72 or 7.5.', '7')).toBe(false);
		expect(statesResult('Check whether $x <= 7$ holds.', '7')).toBe(false);
		expect(statesResult('Then $y = b$.', 'b')).toBe(true);
		expect(statesResult('This is b, the second term.', 'b')).toBe(false);
		expect(statesResult('There is a step missing.', 'a')).toBe(false);
	});

	it('are stated also in emphasis, in code and after a colon', () => {
		for (const text of [
			'so x = 7',
			'that is 7',
			'the result is **7**',
			'x = **7**',
			'x = `7`',
			'x = _7_',
			'the value: 7',
			'and that makes 7.'
		]) {
			expect(statesResult(text, '7'), text).toBe(true);
		}
		for (const text of [
			'step 7 of the proof',
			'which is seven',
			'mix in the ratio 3:7',
			'x = 2*7'
		]) {
			expect(statesResult(text, '7'), text).toBe(false);
		}
		expect(statesResult('The coefficient: **b**.', 'b')).toBe(true);
		expect(statesResult('Remember: a matrix is square here.', 'a')).toBe(false);
	});

	it('are held back by the guard below rung 4 unless the task or the first step states them', () => {
		const checkerSpec = { schema_version: 1 as const, primitive: 'number', expected: 35 };
		const solved = item({
			referenceSolutionMd: '$12 - 5 = 7$.\n\n$7 \\cdot 5 = 35$.',
			hints: null,
			checkerSpec
		});
		const one = tutorContext(solved, 1);
		expect(one.resultSecrets).toEqual(['7']);
		expect(leaks('Subtract: that gives 7.', one.secrets, one.taskMd, one.resultSecrets)).toBe(true);
		expect(leaks('Take 7 away from 12 first.', one.secrets, one.taskMd, one.resultSecrets)).toBe(
			false
		);
		expect(tutorContext(solved, 3).resultSecrets).toEqual([]);
		expect(tutorContext(solved, 4).resultSecrets).toEqual([]);
		const stated = item(
			{ referenceSolutionMd: '$n = 7$.\n\n$7 \\cdot 5 = 35$.', hints: null, checkerSpec },
			'Take $n = 7$.'
		);
		expect(tutorContext(stated, 1).resultSecrets).toEqual([]);
	});
});

describe('the step the tutor works from after a wrong answer (T7)', () => {
	const answer = {
		schema_version: 1,
		display: [
			{ kind: 'math', latex: '3 \\cdot 4 = 12' },
			{ kind: 'math', latex: '12 - 5 = 8' }
		]
	};
	const wrong = { outcome: 'incorrect', outcomeSource: 'cas', answer };

	it('is the line the verifier found wrong, from the verdict that decided', () => {
		expect(firstWrongStepOf(wrong, [{ source: 'cas', firstErrorStep: 2 }])).toEqual({
			line: 2,
			textMd: '$12 - 5 = 8$'
		});
	});

	it("is none for a correct answer, a model's guess, or a line the answer does not have", () => {
		expect(
			firstWrongStepOf({ ...wrong, outcome: 'correct' }, [{ source: 'cas', firstErrorStep: 2 }])
		).toBeNull();
		expect(
			firstWrongStepOf({ ...wrong, outcomeSource: 'ai' }, [{ source: 'ai', firstErrorStep: 1 }])
		).toBeNull();
		expect(firstWrongStepOf(wrong, [{ source: 'cas', firstErrorStep: 5 }])).toBeNull();
		expect(firstWrongStepOf(wrong, [{ source: 'cas', firstErrorStep: null }])).toBeNull();
	});

	it('goes to the model as data, with the instruction to start there', () => {
		const [message] = tutorMessages({
			locale: 'en',
			rung: 4,
			taskMd: 'Compute.',
			skillName: null,
			authoredHints: [],
			firstStepMd: null,
			solutionMd: 'x',
			wrongStep: { line: 2, textMd: '$12 - 5 = 8$' },
			request: 'chat',
			history: [],
			message: 'Where did I go wrong?'
		});
		expect(message.content).toContain('found by the verifier: step 2');
		expect(message.content).toContain('<<<DATA wrong step>>>\n$12 - 5 = 8$');
	});
});

describe('the guard on the tutor stream', () => {
	const isLeak = (text: string) => leaks(text, ['quadratic'], 'Which kind of function is this?');

	it('passes a text that does not state the answer, all of it', async () => {
		const guarded = guardStream(chunks('Think about ', 'the degree ', 'of the term.'), isLeak, 8);
		expect(await collect(guarded.text)).toBe('Think about the degree of the term.');
		expect(guarded.state.stopped).toBe(false);
	});

	it('stops before the answer is sent, also when it arrives in pieces', async () => {
		const guarded = guardStream(
			chunks('It is a polynomial. It is quad', 'ratic, because of the square.'),
			isLeak,
			holdBackFor(['quadratic'])
		);
		const sent = await collect(guarded.text);
		expect(guarded.state.stopped).toBe(true);
		expect(sent).not.toContain('quad');
		expect(sent.length).toBeLessThan('It is a polynomial. It is quad'.length);
	});

	it('catches an answer that sits in the last held back part', async () => {
		const guarded = guardStream(chunks('The answer: quadratic'), isLeak, 100);
		expect(await collect(guarded.text)).toBe('');
		expect(guarded.state.stopped).toBe(true);
	});
});
