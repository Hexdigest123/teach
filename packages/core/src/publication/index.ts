/**
 * The publication threshold of docs/06 (stage 10): a course becomes active when approved
 * templates cover a set share of the total exam weight. The rest of the pipeline keeps running;
 * a skill without approved items is shown to the learner as "content pending".
 */

export const DEFAULT_PUBLICATION_THRESHOLD = 0.6;

export interface CoverageSkill {
	skillId: string;
	/** Share of the points of the old exams that involve the skill, 0 to 1. */
	examWeight: number;
	/** Approved templates with the purpose `check` that train the skill. */
	approvedTemplates: number;
}

export interface PublicationCoverage {
	/** The share of the total exam weight that skills with an approved template carry, 0 to 1. */
	coverage: number;
	threshold: number;
	reached: boolean;
	/** The weight that counts: the exam weight, or an equal weight per skill when no exam gave one. */
	basis: 'exam_weight' | 'equal';
	covered: string[];
	/** Skills without an approved template, the heaviest first: what to review next. */
	uncovered: string[];
}

/**
 * Pure. A course with no exam weight at all (no old exam was uploaded) counts every skill the
 * same. A course without skills covers nothing and never reaches the threshold.
 */
export function publicationCoverage(
	skills: readonly CoverageSkill[],
	threshold: number = DEFAULT_PUBLICATION_THRESHOLD
): PublicationCoverage {
	if (!(threshold > 0 && threshold <= 1)) throw new RangeError('The threshold is a share above 0');
	const total = skills.reduce((sum, skill) => sum + Math.max(0, skill.examWeight), 0);
	const basis = total > 0 ? 'exam_weight' : 'equal';
	const weight = (skill: CoverageSkill): number =>
		basis === 'equal' ? 1 : Math.max(0, skill.examWeight);
	const all = basis === 'equal' ? skills.length : total;
	const covered = skills.filter((skill) => skill.approvedTemplates > 0);
	const share = all === 0 ? 0 : covered.reduce((sum, skill) => sum + weight(skill), 0) / all;
	// Rounding noise of a sum of shares must not keep a course at 0.5999999 below 0.6.
	const coverage = Math.min(1, Math.round(share * 1e9) / 1e9);
	return {
		coverage,
		threshold,
		reached: skills.length > 0 && coverage >= threshold,
		basis,
		covered: covered.map((skill) => skill.skillId),
		uncovered: skills
			.filter((skill) => skill.approvedTemplates === 0)
			.sort((a, b) => weight(b) - weight(a) || (a.skillId < b.skillId ? -1 : 1))
			.map((skill) => skill.skillId)
	};
}

/** A skill is supplied when it has at least this many active check variants (docs/06). */
export const SUPPLIED_VARIANTS = 6;
