import {
	emptyMath,
	type ChoiceValue,
	type GapsValue,
	type MathJson,
	type MathValue,
	type MatrixValue,
	type OrderingValue,
	type StepsValue
} from './types.ts';

/**
 * The inputs hold what a person typed as plain values; `AnswerArea` reports those. These read one
 * back into the state of its input, for a sitting that is resumed after a reload. Anything that
 * does not have the expected shape is ignored, so a bad value leaves the input empty.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

export function seedMath(value: unknown): MathValue | null {
	if (!isRecord(value) || typeof value.latex !== 'string') return null;
	return { latex: value.latex, json: (value.json ?? null) as MathJson | null };
}

export function seedMatrix(value: unknown): MatrixValue | undefined {
	if (!isRecord(value) || !Array.isArray(value.cells)) return undefined;
	const cells = value.cells.map((row) =>
		Array.isArray(row) ? row.map((cell) => seedMath(cell) ?? emptyMath()) : []
	);
	return cells.length > 0 ? { cells } : undefined;
}

export function seedSteps(value: unknown): StepsValue | undefined {
	if (!isRecord(value) || !Array.isArray(value.steps)) return undefined;
	const steps = value.steps.map((step) => ({
		math: (isRecord(step) && seedMath(step.math)) || emptyMath(),
		note: isRecord(step) && typeof step.note === 'string' ? step.note : ''
	}));
	return steps.length > 0 ? { steps } : undefined;
}

const strings = (value: unknown): string[] | null =>
	Array.isArray(value) && value.every((entry) => typeof entry === 'string') ? value : null;

export const seedChoice = (value: unknown): ChoiceValue => strings(value) ?? [];

/** An order is kept only when it lists exactly the pieces there are. */
export function seedOrder(value: unknown, pieceIds: readonly string[]): OrderingValue | null {
	const ids = strings(value);
	if (ids === null || ids.length !== pieceIds.length) return null;
	return new Set(ids).size === ids.length && ids.every((id) => pieceIds.includes(id)) ? ids : null;
}

export function seedGaps(value: unknown): GapsValue {
	if (!isRecord(value)) return {};
	return Object.fromEntries(
		Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
	);
}

export const seedCode = (value: unknown): string | null =>
	typeof value === 'string' ? value : null;
