import { z } from 'zod';

/** The most criteria a rubric has: more cannot be assessed in one answer with any care. */
export const MAX_CRITERIA = 12;

export const criterionSchema = z.strictObject({
	id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
	text: z.string().min(1).max(600),
	points: z.number().int().min(1).max(100)
});

/**
 * The rubric of a proof task, as stored in the checker specification of its item (`primitive`
 * `rubric`). `pass_points` defaults to all points; `min_chars` is the shortest answer that is
 * assessed at all.
 */
export const rubricSpecSchema = z.object({
	schema_version: z.literal(1),
	primitive: z.literal('rubric').optional(),
	criteria: z.array(criterionSchema).min(1).max(MAX_CRITERIA),
	pass_points: z.number().int().min(1).optional(),
	min_chars: z.number().int().min(1).max(10_000).optional()
});

export type Criterion = z.infer<typeof criterionSchema>;

export interface Rubric {
	criteria: Criterion[];
	totalPoints: number;
	/** The points at which an answer is correct. */
	passPoints: number;
	minChars: number;
}

export const DEFAULT_MIN_CHARS = 40;

/** The rubric of a checker specification, or null when it holds none or an invalid one. */
export function parseRubric(spec: unknown): Rubric | null {
	const parsed = rubricSpecSchema.safeParse(spec);
	if (!parsed.success) return null;
	const { criteria, pass_points, min_chars } = parsed.data;
	if (new Set(criteria.map((criterion) => criterion.id)).size !== criteria.length) return null;
	const totalPoints = criteria.reduce((sum, criterion) => sum + criterion.points, 0);
	if (pass_points !== undefined && pass_points > totalPoints) return null;
	return {
		criteria,
		totalPoints,
		passPoints: pass_points ?? totalPoints,
		minChars: min_chars ?? DEFAULT_MIN_CHARS
	};
}

/** Correct from the pass mark on, partial with some points, incorrect with none. */
export function outcomeOfPoints(
	rubric: Pick<Rubric, 'passPoints'>,
	points: number
): 'correct' | 'partial' | 'incorrect' {
	if (points >= rubric.passPoints) return 'correct';
	return points > 0 ? 'partial' : 'incorrect';
}

/** The characters that count towards the minimum length: whitespace does not. */
export const substantiveLength = (text: string): number => text.replace(/\s+/g, '').length;

/** An empty answer or one below the minimum is zero by rule; no model is asked. */
export const belowMinimum = (rubric: Pick<Rubric, 'minChars'>, text: string): boolean =>
	substantiveLength(text) < rubric.minChars;
