import type { Json } from '../index';
import { PLACEHOLDER } from './schema';

/**
 * Plain text for MathJSON, for the screens of the authors: a number, a fraction, `sqrt(2)`,
 * a matrix as rows in brackets. It reads values; it does not typeset them.
 */
const infix: Record<string, string> = {
	Add: '+',
	Subtract: '-',
	Multiply: '*',
	Divide: '/',
	Power: '^'
};

function text(node: Json, depth: number): string {
	if (depth > 12) return '...';
	if (node === null) return 'null';
	if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean')
		return String(node);
	if (Array.isArray(node)) {
		const [head, ...rest] = node;
		if (head === 'List')
			return `[${rest.map((entry) => text(entry as Json, depth + 1)).join(', ')}]`;
		if (head === 'Rational' && rest.length === 2)
			return `${text(rest[0] as Json, depth + 1)}/${text(rest[1] as Json, depth + 1)}`;
		if (typeof head === 'string' && head in infix && rest.length === 2)
			return `(${text(rest[0] as Json, depth + 1)} ${infix[head]} ${text(rest[1] as Json, depth + 1)})`;
		if (head === 'Negate' && rest.length === 1) return `-${text(rest[0] as Json, depth + 1)}`;
		if (typeof head === 'string')
			return `${head.toLowerCase()}(${rest.map((entry) => text(entry as Json, depth + 1)).join(', ')})`;
		return `{${node.map((entry) => text(entry, depth + 1)).join(', ')}}`;
	}
	if ('num' in node && typeof node['num'] === 'string') return node['num'];
	if ('sym' in node && typeof node['sym'] === 'string') return node['sym'];
	return `{${Object.entries(node)
		.map(([key, value]) => `${key}: ${text(value, depth + 1)}`)
		.join(', ')}}`;
}

export const formatMath = (node: Json): string => text(node, 0);

/** The prompt of a template with each placeholder replaced by the text of its parameter. */
export function renderPrompt(promptTemplate: string, params: Json): string {
	const named =
		typeof params === 'object' && params !== null && !Array.isArray(params) ? params : {};
	return promptTemplate.replace(PLACEHOLDER, (whole, name: string) =>
		name in named ? formatMath(named[name] as Json) : whole
	);
}
