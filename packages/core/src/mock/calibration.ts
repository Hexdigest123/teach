/** How often learners got tasks of one kind right for one skill. */
export interface KindCount {
	attempts: number;
	correct: number;
}

export interface SkillCalibrationInput {
	skillId: string;
	/** Generated variants of the skill. */
	variants: KindCount;
	/** The original tasks of exams, in exam mode. */
	exam: KindCount;
}

export type Deviation = 'variants_easier' | 'variants_harder' | 'aligned' | 'insufficient';

export interface SkillCalibration {
	skillId: string;
	variantRate: number | null;
	examRate: number | null;
	variantAttempts: number;
	examAttempts: number;
	/** Variant accuracy minus exam accuracy, in percentage points; null without data on both sides. */
	gap: number | null;
	deviation: Deviation;
}

export interface CalibrationOptions {
	/** Attempts needed on each side before a skill is judged. */
	minAttempts: number;
	/** Percentage points of difference that count as a deviation. */
	threshold: number;
}

export const defaultCalibration: CalibrationOptions = { minAttempts: 5, threshold: 15 };

const rateOf = (count: KindCount): number | null =>
	count.attempts > 0 ? count.correct / count.attempts : null;

/**
 * Compares the success on generated variants with the success on the original exam tasks of the
 * same skill. A skill whose variants are easier (or harder) by `threshold` points or more, with
 * enough attempts on both sides, is flagged. The skills with the largest gaps come first; the
 * ones that cannot be judged yet come last.
 */
export function calibrationReport(
	inputs: readonly SkillCalibrationInput[],
	options: CalibrationOptions = defaultCalibration
): SkillCalibration[] {
	const rows = inputs.map((input): SkillCalibration => {
		const variantRate = rateOf(input.variants);
		const examRate = rateOf(input.exam);
		const enough =
			input.variants.attempts >= options.minAttempts && input.exam.attempts >= options.minAttempts;
		const gap =
			variantRate !== null && examRate !== null
				? Math.round((variantRate - examRate) * 1000) / 10
				: null;
		let deviation: Deviation = 'insufficient';
		if (enough && gap !== null) {
			deviation =
				gap >= options.threshold
					? 'variants_easier'
					: gap <= -options.threshold
						? 'variants_harder'
						: 'aligned';
		}
		return {
			skillId: input.skillId,
			variantRate,
			examRate,
			variantAttempts: input.variants.attempts,
			examAttempts: input.exam.attempts,
			gap,
			deviation
		};
	});
	const rank = (row: SkillCalibration) => (row.deviation === 'insufficient' ? 1 : 0);
	return rows.sort(
		(a, b) =>
			rank(a) - rank(b) ||
			Math.abs(b.gap ?? 0) - Math.abs(a.gap ?? 0) ||
			(a.skillId < b.skillId ? -1 : 1)
	);
}

/** The skills the editors should look at. */
export const deviatingSkills = (report: readonly SkillCalibration[]): SkillCalibration[] =>
	report.filter(
		(row) => row.deviation === 'variants_easier' || row.deviation === 'variants_harder'
	);
