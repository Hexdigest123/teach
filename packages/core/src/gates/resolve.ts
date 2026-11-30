import type { CheckerSpec, Json } from '../index';

/**
 * A template's checker specification names a primitive and its options. What differs from
 * variant to variant is filled in when a variant is made:
 *
 * - `{ "$answer": true }` becomes the answer that the solver computed;
 * - `{ "$param": "A" }` becomes the value of the parameter `A`;
 * - `expected` may be left out: where the primitive has one, it is the solver's answer.
 *
 * The result is the resolved specification that an item carries.
 */

export class ResolveError extends Error {
	override readonly name = 'ResolveError';
}

/** Primitives whose `expected` is the answer itself, so that the solver can fill it in. */
const expectedIsAnswer = new Set([
	'number',
	'probability',
	'expression',
	'function',
	'number_set',
	'expression_set',
	'set_equal',
	'interval',
	'matrix',
	'span',
	'distribution',
	'choice',
	'ordering',
	'gaps',
	'code_io'
]);

type Obj = { [key: string]: Json };
const isObject = (value: unknown): value is Obj =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

function substitute(value: Json, lookup: (marker: Obj) => Json | undefined): Json {
	if (Array.isArray(value)) return value.map((entry) => substitute(entry, lookup));
	if (!isObject(value)) return value;
	if ('$answer' in value || '$param' in value) {
		const replaced = lookup(value);
		if (replaced === undefined)
			throw new ResolveError('A reference in the checker cannot be resolved.');
		return replaced;
	}
	return Object.fromEntries(
		Object.entries(value).map(([key, entry]) => [key, substitute(entry, lookup)])
	);
}

export function resolveChecker(spec: CheckerSpec, params: Json, answer: Json): CheckerSpec {
	const named = isObject(params) ? params : {};
	const resolved = substitute(spec as unknown as Json, (marker) => {
		if (marker['$answer'] === true) return answer;
		const name = marker['$param'];
		if (typeof name === 'string' && name in named) return named[name];
		throw new ResolveError(
			`The checker refers to the parameter "${typeof name === 'string' ? name : 'unnamed'}", which is not there.`
		);
	}) as unknown as CheckerSpec;
	if (resolved['expected'] === undefined && expectedIsAnswer.has(resolved.primitive ?? ''))
		return { ...resolved, expected: answer };
	return resolved;
}

/** Fills in a stand-in for every reference, to check the shape of the options before any run. */
export function withStandIns(spec: CheckerSpec, standIn: Json): CheckerSpec {
	const filled = substitute(spec as unknown as Json, () => standIn) as unknown as CheckerSpec;
	if (filled['expected'] === undefined && expectedIsAnswer.has(filled.primitive ?? ''))
		return { ...filled, expected: standIns[filled.primitive ?? ''] ?? 0 };
	return filled;
}

const standIns: Record<string, Json> = {
	number: 0,
	probability: 0,
	expression: 0,
	function: 0,
	number_set: [],
	expression_set: [],
	set_equal: [],
	interval: [{ lo: 0, hi: 1 }],
	matrix: ['List', ['List', 0]],
	span: [],
	distribution: { family: 'normal', params: {} },
	choice: 'a',
	ordering: [],
	gaps: ['a'],
	code_io: [0]
};

export const referenceStandIns: Json[] = [0, [], ['List', ['List', 0]]];
