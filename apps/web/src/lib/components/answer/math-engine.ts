import type { MathJson, MathValue } from './types.ts';

/** The part of the compute engine that the inputs use. */
interface Parser {
	parse(latex: string): { isValid: boolean; json: unknown };
}

let loading: Promise<Parser | null> | undefined;

/**
 * The parser that turns LaTeX into MathJSON, loaded when the first math input
 * needs it and kept. It is large, so it is never imported at the top of a
 * file. Null when it could not be loaded: the inputs then report no MathJSON
 * and the person's LaTeX is still kept.
 */
export function loadMathEngine(): Promise<Parser | null> {
	loading ??= import('@cortex-js/compute-engine').then(
		({ ComputeEngine }) => new ComputeEngine() as unknown as Parser,
		() => null
	);
	return loading;
}

/** MathJSON of a formula; null for an empty or a malformed one. */
export function toMathJson(parser: Parser | null, latex: string): MathJson | null {
	if (!parser || latex.trim() === '') return null;
	try {
		const parsed = parser.parse(latex);
		return parsed.isValid ? (parsed.json as MathJson) : null;
	} catch {
		return null;
	}
}

export function toMathValue(parser: Parser | null, latex: string): MathValue {
	return { latex, json: toMathJson(parser, latex) };
}
