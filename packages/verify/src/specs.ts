import { z } from 'zod';
import { distributionSchema, intervalSchema, type Primitive } from './answers';
import { mathJsonSchema, matrixSchema, vectorListSchema } from './mathjson';

const assumption = z.enum([
	'real',
	'positive',
	'negative',
	'nonnegative',
	'nonpositive',
	'nonzero',
	'integer',
	'rational'
]);

/** Options that every primitive accepts. */
const common = {
	/** Properties of variables, such as `{ a: ['positive'] }`. */
	assumptions: z.record(z.string(), z.array(assumption)).optional(),
	/** Where numeric agreement is tried: `{ x: [-3, 3] }`. */
	domain: z.record(z.string(), z.tuple([z.number(), z.number()])).optional()
};

const tolerance = z.union([
	z.literal('exact'),
	z
		.strictObject({ abs: z.number().min(0).optional(), rel: z.number().min(0).optional() })
		.refine((t) => (t.abs ?? 0) > 0 || (t.rel ?? 0) > 0, 'needs a positive abs or rel')
]);
const partial = z.enum(['none', 'proportional']);
const idList = z.array(z.union([z.string(), z.number().int()])).max(200);
const choiceExpected = z.union([z.string(), z.number().int(), idList]);

export const matrixProperties = [
	'diagonal',
	'upper_triangular',
	'lower_triangular',
	'identity',
	'symmetric',
	'invertible',
	'orthogonal_matrix',
	'orthonormal',
	'idempotent',
	'projection',
	'positive_semidefinite',
	'positive_definite',
	'stochastic',
	'column_stochastic',
	'doubly_stochastic'
] as const;
const matrixProperty = z.enum(matrixProperties);

const spec = <P extends string, S extends z.ZodRawShape>(primitive: P, shape: S) =>
	z.strictObject({ primitive: z.literal(primitive), ...common, ...shape });

/** The checker specification an item carries: a primitive from the fixed library and its options. */
export const checkerSpecSchema = z.discriminatedUnion('primitive', [
	spec('number', {
		expected: mathJsonSchema,
		tolerance: tolerance.optional(),
		form: z.enum(['any', 'integer', 'fraction', 'decimal']).optional(),
		decimal_places: z.number().int().min(0).max(20).optional()
	}),
	spec('probability', {
		expected: mathJsonSchema,
		tolerance: tolerance.optional(),
		form: z.enum(['any', 'fraction', 'decimal']).optional(),
		decimal_places: z.number().int().min(0).max(20).optional()
	}),
	spec('expression', {
		expected: mathJsonSchema,
		variables: z.array(z.string()).max(20).optional(),
		form: z.enum(['any', 'expanded', 'factored']).optional()
	}),
	spec('function', {
		expected: mathJsonSchema,
		variables: z.array(z.string()).max(20).optional(),
		form: z.enum(['any', 'expanded', 'factored']).optional()
	}),
	spec('number_set', {
		expected: z.array(mathJsonSchema).max(60),
		tolerance: tolerance.optional()
	}),
	spec('expression_set', { expected: z.array(mathJsonSchema).max(60) }),
	spec('set_equal', {
		element: z.enum(['number', 'expression']),
		expected: z.array(mathJsonSchema).max(60),
		tolerance: tolerance.optional()
	}),
	spec('interval', { expected: z.array(intervalSchema).min(1).max(12) }),
	spec('matrix', { expected: matrixSchema, tolerance: tolerance.optional() }),
	spec('span', { expected: vectorListSchema }),
	spec('basis', { target: vectorListSchema }),
	spec('eigenpairs', {
		matrix: matrixSchema,
		/** Every eigenspace is given completely. Default true. */
		complete: z.boolean().optional(),
		require_multiplicity: z.boolean().optional()
	}),
	spec('factorisation', {
		target: matrixSchema,
		/** One property per factor, or null for no condition on that factor. */
		factors: z.array(matrixProperty.nullable()).min(1).max(8)
	}),
	spec('property', {
		predicate: matrixProperty,
		shape: z.tuple([z.number().int().min(1), z.number().int().min(1)]).optional()
	}),
	spec('distribution', { expected: distributionSchema }),
	spec('gradient', {
		function: z.union([mathJsonSchema, z.array(mathJsonSchema)]),
		variables: z.array(z.string()).min(1).max(12),
		shape: z.enum(['gradient', 'jacobian', 'hessian']).optional()
	}),
	spec('steps', {
		kind: z.enum(['expression', 'equation']).optional(),
		/** The final answer. Without it a derivation can be commented on but not decided. */
		expected: mathJsonSchema.optional()
	}),
	spec('choice', { expected: choiceExpected, partial: partial.optional() }),
	spec('ordering', { expected: idList, partial: partial.optional() }),
	spec('gaps', {
		/** One entry per gap: the accepted filling, or a list of accepted fillings. */
		expected: z
			.array(z.union([z.string(), z.number().int(), idList]))
			.min(1)
			.max(200),
		partial: partial.optional(),
		case_sensitive: z.boolean().optional()
	}),
	spec('code_io', {
		expected: z.array(z.unknown()).min(1).max(500),
		tolerance: z
			.strictObject({ abs: z.number().min(0).optional(), rel: z.number().min(0).optional() })
			.optional(),
		partial: partial.optional()
	})
]);

export type CheckerSpec = z.input<typeof checkerSpecSchema>;

/** The answer schema that belongs to a specification (a `set_equal` takes the answer of its element type). */
export function answerPrimitive(
	spec: Pick<CheckerSpec, 'primitive'> & { element?: string }
): Primitive {
	if (spec.primitive === 'set_equal') {
		return spec.element === 'number' ? 'number_set' : 'expression_set';
	}
	return spec.primitive;
}
