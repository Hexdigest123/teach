import type { CheckerSpec, Json } from '../index';

/**
 * The library of transformations that G4 and G5 apply to the solver's answer. Everything works
 * on the answer as MathJSON, which is what the solver's output is turned into.
 *
 * `equivalentForms` must all be accepted by a correct checker: they change the form and never the
 * value. `perturbations` must all be rejected: each one changes the value for certain, so a
 * checker that accepts one is too lenient. A transformation that cannot be shown to keep (or
 * change) the value for an answer is not offered for it.
 */

export interface Variant {
	label: string;
	answer: Json;
}

type Obj = { [key: string]: Json };

const isObject = (value: Json): value is Obj =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isList = (value: Json): value is Json[] => Array.isArray(value) && value[0] === 'List';

/** Applies `change` to every entry of a vector or a matrix written with the `List` head. */
export function mapEntries(node: Json, change: (entry: Json) => Json): Json {
	if (!isList(node)) return change(node);
	return [
		'List',
		...node.slice(1).map((child) => (isList(child) ? mapEntries(child, change) : change(child)))
	];
}

function firstEntryChanged(node: Json, change: (entry: Json) => Json): Json {
	let done = false;
	return mapEntries(node, (entry) => {
		if (done) return entry;
		done = true;
		return change(entry);
	});
}

const plus = (x: Json, n: number): Json => ['Add', x, n];
const minus = (x: Json, n: number): Json => ['Subtract', x, n];

/** An exact decimal for n/d when d has no prime factor but 2 and 5. */
function exactDecimal(n: number, d: number): string | null {
	if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d) || d <= 0) return null;
	let rest = d;
	let twos = 0;
	let fives = 0;
	while (rest % 2 === 0) {
		rest /= 2;
		twos += 1;
	}
	while (rest % 5 === 0) {
		rest /= 5;
		fives += 1;
	}
	if (rest !== 1) return null;
	const places = Math.max(twos, fives);
	if (places > 12) return null;
	const scaled = (BigInt(n) * 10n ** BigInt(places)) / BigInt(d);
	const negative = scaled < 0n;
	const digits = (negative ? -scaled : scaled).toString().padStart(places + 1, '0');
	const text =
		places === 0 ? `${digits}.0` : `${digits.slice(0, -places)}.${digits.slice(-places)}`;
	return negative ? `-${text}` : text;
}

function decimalForm(x: Json): Json | null {
	if (typeof x === 'number' && Number.isSafeInteger(x)) return { num: `${x}.0` };
	if (
		Array.isArray(x) &&
		x[0] === 'Rational' &&
		typeof x[1] === 'number' &&
		typeof x[2] === 'number'
	) {
		const text = exactDecimal(x[1], x[2]);
		return text === null ? null : { num: text };
	}
	return null;
}

/** Forms of one value: its own value written another way. */
function scalarForms(x: Json, withDecimal: boolean): Variant[] {
	const forms: Variant[] = [
		{ label: 'plus_zero', answer: ['Add', x, 0] },
		{ label: 'times_one', answer: ['Multiply', 1, x] },
		{ label: 'unsimplified', answer: ['Divide', ['Multiply', 2, x], 2] }
	];
	const decimal = withDecimal ? decimalForm(x) : null;
	if (decimal !== null) forms.push({ label: 'decimal', answer: decimal });
	return forms;
}

/** The forms that a requested shape of the answer (an integer, a fraction, places) would refuse. */
function formIsFixed(spec: CheckerSpec): boolean {
	const form = spec['form'];
	return (typeof form === 'string' && form !== 'any') || spec['decimal_places'] !== undefined;
}

const reversed = (list: Json[]): Json[] => [...list].reverse();

export function equivalentForms(spec: CheckerSpec, answer: Json): Variant[] {
	if (formIsFixed(spec)) return [];
	const primitive = spec.primitive;
	switch (primitive) {
		case 'number':
		case 'probability':
		case 'expression':
		case 'function':
			return scalarForms(answer, primitive === 'number' || primitive === 'probability');
		case 'number_set':
		case 'expression_set':
		case 'set_equal': {
			if (!Array.isArray(answer)) return [];
			const forms: Variant[] = [];
			if (answer.length > 1) forms.push({ label: 'reordered', answer: reversed(answer) });
			if (answer.length > 0) {
				forms.push({ label: 'plus_zero', answer: answer.map((e) => ['Add', e, 0]) });
				forms.push({
					label: 'unsimplified',
					answer: answer.map((e) => ['Divide', ['Multiply', 2, e], 2])
				});
			}
			return forms;
		}
		case 'matrix':
		case 'gradient':
		case 'property':
			return [
				{ label: 'plus_zero', answer: mapEntries(answer, (e) => ['Add', e, 0]) },
				{ label: 'times_one', answer: mapEntries(answer, (e) => ['Multiply', 1, e]) }
			];
		case 'span':
		case 'basis': {
			if (!Array.isArray(answer)) return [];
			const forms: Variant[] = [
				{
					label: 'rescaled',
					answer: answer.map((vector) => mapEntries(vector, (e) => ['Multiply', 2, e]))
				}
			];
			if (answer.length > 1) forms.push({ label: 'reordered', answer: reversed(answer) });
			return forms;
		}
		case 'eigenpairs': {
			if (!Array.isArray(answer)) return [];
			const rescale = (pair: Json): Json => {
				if (!isObject(pair)) return pair;
				const next: Obj = { ...pair };
				if (Array.isArray(pair['vectors']))
					next['vectors'] = pair['vectors'].map((v) => mapEntries(v, (e) => ['Multiply', 2, e]));
				if (pair['vector'] !== undefined)
					next['vector'] = mapEntries(pair['vector'], (e) => ['Multiply', 2, e]);
				return next;
			};
			const forms: Variant[] = [{ label: 'rescaled', answer: answer.map(rescale) }];
			if (answer.length > 1) forms.push({ label: 'reordered', answer: reversed(answer) });
			return forms;
		}
		case 'factorisation':
			return Array.isArray(answer)
				? [
						{
							label: 'plus_zero',
							answer: answer.map((m) => mapEntries(m, (e) => ['Add', e, 0]))
						}
					]
				: [];
		case 'interval':
			return Array.isArray(answer) && answer.length > 1
				? [{ label: 'reordered', answer: reversed(answer) }]
				: [];
		case 'choice':
			return Array.isArray(answer) && answer.length > 1
				? [{ label: 'reordered', answer: reversed(answer) }]
				: [];
		default:
			return [];
	}
}

const NOT_AN_OPTION = '__not_an_option__';

export function perturbations(spec: CheckerSpec, answer: Json): Variant[] {
	const primitive = spec.primitive;
	switch (primitive) {
		case 'number':
		case 'probability':
		case 'expression':
		case 'function':
			return [
				{ label: 'plus_one', answer: plus(answer, 1) },
				{ label: 'minus_one', answer: minus(answer, 1) }
			];
		case 'number_set':
		case 'expression_set':
		case 'set_equal': {
			if (!Array.isArray(answer) || answer.length === 0) return [];
			const first = answer[0] as Json;
			const forms: Variant[] = [
				{ label: 'entry_plus_one', answer: [plus(first, 1), ...answer.slice(1)] },
				{ label: 'extra_element', answer: [...answer, plus(first, 1_000_003)] }
			];
			if (answer.length > 1) forms.push({ label: 'element_dropped', answer: answer.slice(1) });
			return forms;
		}
		case 'matrix':
		case 'gradient':
			return [{ label: 'entry_plus_one', answer: firstEntryChanged(answer, (e) => plus(e, 1)) }];
		case 'eigenpairs': {
			if (!Array.isArray(answer) || !isObject(answer[0] as Json)) return [];
			const pair = answer[0] as Obj;
			return [
				{
					label: 'value_plus_one',
					answer: [{ ...pair, value: plus(pair['value'] as Json, 1) }, ...answer.slice(1)]
				}
			];
		}
		case 'interval': {
			if (!Array.isArray(answer) || !isObject(answer[0] as Json)) return [];
			const first = answer[0] as Obj;
			const hi = first['hi'] as Json;
			if (typeof hi === 'string' && /infinity/i.test(hi)) return [];
			return [
				{ label: 'end_plus_one', answer: [{ ...first, hi: plus(hi, 1) }, ...answer.slice(1)] }
			];
		}
		case 'choice':
			return [
				{
					label: 'not_an_option',
					answer: Array.isArray(answer) ? [...answer, NOT_AN_OPTION] : NOT_AN_OPTION
				}
			];
		case 'ordering': {
			if (!Array.isArray(answer) || answer.length < 2 || answer[0] === answer[1]) return [];
			return [
				{ label: 'swapped', answer: [answer[1] as Json, answer[0] as Json, ...answer.slice(2)] }
			];
		}
		case 'gaps': {
			if (!Array.isArray(answer) || answer.length === 0) return [];
			return [{ label: 'gap_changed', answer: ['__wrong__', ...answer.slice(1)] }];
		}
		default:
			return [];
	}
}
