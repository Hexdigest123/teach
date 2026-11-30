import { z } from 'zod';

/**
 * MathJSON as the math editor produces it and the verifier accepts it: numbers, symbols and
 * function applications. The verifier decides which operators it knows; this schema only
 * checks the shape, so a learner payload cannot smuggle in anything but JSON data.
 */
export type MathJson =
	number | string | { num: string } | { sym: string } | { fn: MathJson[] } | MathJson[];

export const mathJsonSchema: z.ZodType<MathJson> = z.lazy(() =>
	z.union([
		z.number().finite(),
		z.string().max(200),
		z.strictObject({ num: z.string().max(200) }),
		z.strictObject({ sym: z.string().max(64) }),
		z.strictObject({ fn: z.array(mathJsonSchema).min(1).max(200) }),
		z.array(mathJsonSchema).max(200)
	])
);

/** Builders. A vector or matrix of symbols needs the explicit `List` head: `['x', 'y']` would read as an operator. */
export const mj = {
	apply: (head: string, ...args: MathJson[]): MathJson => [head, ...args],
	list: (...items: MathJson[]): MathJson => ['List', ...items],
	vector: (...entries: MathJson[]): MathJson => ['List', ...entries],
	matrix: (rows: MathJson[][]): MathJson => ['List', ...rows.map((row) => ['List', ...row])]
};

export const vectorSchema = mathJsonSchema;
export const vectorListSchema = z.array(vectorSchema).max(12);
export const matrixSchema = mathJsonSchema;
