import { z } from 'zod';
import { mathJsonSchema, matrixSchema, vectorListSchema } from './mathjson';

/** A choice, an item of an ordering and a filling of a gap are texts or whole numbers. */
const idSchema = z.union([z.string().max(200), z.number().int()]);

export const intervalSchema = z.strictObject({
	lo: mathJsonSchema,
	hi: mathJsonSchema,
	lo_closed: z.boolean().optional(),
	hi_closed: z.boolean().optional()
});

export const eigenpairSchema = z.strictObject({
	value: mathJsonSchema,
	vectors: vectorListSchema.min(1).optional(),
	vector: mathJsonSchema.optional(),
	multiplicity: z.number().int().min(1).optional()
});

export const distributionFamilies = [
	'normal',
	'exponential',
	'uniform',
	'bernoulli',
	'geometric',
	'binomial',
	'poisson'
] as const;

export const distributionSchema = z.strictObject({
	family: z.enum(distributionFamilies),
	params: z.record(z.string().max(32), mathJsonSchema)
});

/** Output values of learner functions, as the runner returns them. */
export type JsonValue =
	null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
	z.union([
		z.null(),
		z.boolean(),
		z.number(),
		z.string().max(10_000),
		z.array(jsonValueSchema).max(1000),
		z.record(z.string().max(200), jsonValueSchema)
	])
);

/** The shape of a learner's answer, per checker primitive. */
export const answerSchemas = {
	number: mathJsonSchema,
	probability: mathJsonSchema,
	expression: mathJsonSchema,
	function: mathJsonSchema,
	number_set: z.array(mathJsonSchema).max(60),
	expression_set: z.array(mathJsonSchema).max(60),
	interval: z.array(intervalSchema).min(1).max(12),
	matrix: matrixSchema,
	span: vectorListSchema,
	basis: vectorListSchema,
	eigenpairs: z.array(eigenpairSchema).min(1).max(13),
	factorisation: z.array(matrixSchema).min(1).max(8),
	property: matrixSchema,
	distribution: distributionSchema,
	gradient: matrixSchema,
	steps: z.array(mathJsonSchema).min(1).max(40),
	choice: z.union([idSchema, z.array(idSchema).max(200)]),
	ordering: z.array(idSchema).max(200),
	gaps: z.array(idSchema).max(200),
	code_io: z.array(jsonValueSchema).max(500)
} as const;

export type Primitive = keyof typeof answerSchemas;
export type Answer<P extends Primitive = Primitive> = z.input<(typeof answerSchemas)[P]>;

export const primitives = Object.keys(answerSchemas) as Primitive[];

export function isPrimitive(name: string): name is Primitive {
	return Object.hasOwn(answerSchemas, name);
}

/** Validates an answer payload for a primitive. Use at the route that receives it. */
export function parseAnswer<P extends Primitive>(primitive: P, answer: unknown) {
	return answerSchemas[primitive].safeParse(answer);
}
