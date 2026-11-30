import type { VerdictSource } from '../learning';
import {
	DEFAULT_PUBLICATION_THRESHOLD,
	SUPPLIED_VARIANTS,
	publicationCoverage
} from '../publication';

export type CoverageSource = Extract<VerdictSource, 'cas' | 'tests' | 'key' | 'ai'>;
export const coverageSources: readonly CoverageSource[] = ['cas', 'key', 'tests', 'ai'];

const keyPrimitives = new Set(['choice', 'ordering', 'gaps']);

/** Which source of verdicts judges an item, from the primitive of its checker. */
export function verdictSourceOfPrimitive(primitive: string | null | undefined): CoverageSource {
	if (primitive === 'code_io') return 'tests';
	if (primitive === 'rubric') return 'ai';
	if (primitive !== null && primitive !== undefined && keyPrimitives.has(primitive)) return 'key';
	return 'cas';
}

export interface SourceCoverageSkill {
	id: string;
	name: string;
	examWeight: number;
}

/** One item that can serve a skill: its status, purpose and the source that judges it. */
export interface CoverageItem {
	skillId: string;
	templateId: string | null;
	status: 'draft' | 'active' | 'suspended' | 'retired';
	purpose: 'probe' | 'worked_example' | 'practice' | 'check';
	source: CoverageSource;
}

export interface CoverageTemplate {
	skillId: string;
	status: 'draft' | 'validated' | 'rejected' | 'approved' | 'suspended' | 'retired';
}

export interface SkillCoverage {
	skillId: string;
	name: string;
	examWeight: number;
	approvedTemplates: number;
	/** Active check variants. */
	variants: number;
	bySource: Record<CoverageSource, number>;
	suspended: number;
	supplied: boolean;
	/** At least one approved template. */
	covered: boolean;
}

export interface CoverageReport {
	skills: SkillCoverage[];
	totalWeight: number;
	/** Share of the exam weight of skills with an approved template, between 0 and 1. */
	coveredShare: number;
	/** Share of the exam weight of skills that are supplied. */
	suppliedShare: number;
	threshold: number;
	thresholdReached: boolean;
	bySource: Record<CoverageSource, number>;
}

const emptySources = (): Record<CoverageSource, number> => ({ cas: 0, key: 0, tests: 0, ai: 0 });

/**
 * The coverage report: per skill how many approved templates and active check variants exist and
 * which verdict source judges them, and the share of exam weight that is covered. A skill with
 * no weight at all still shows its row. Sorted by exam weight, heaviest first.
 */
export function coverageReport(
	skills: readonly SourceCoverageSkill[],
	templates: readonly CoverageTemplate[],
	items: readonly CoverageItem[],
	options: { threshold?: number; supplied?: number } = {}
): CoverageReport {
	const threshold = options.threshold ?? DEFAULT_PUBLICATION_THRESHOLD;
	const supplied = options.supplied ?? SUPPLIED_VARIANTS;
	const rows = skills.map((skill): SkillCoverage => {
		const own = items.filter((item) => item.skillId === skill.id && item.purpose === 'check');
		const bySource = emptySources();
		let suspended = 0;
		for (const item of own) {
			if (item.status === 'active') bySource[item.source] += 1;
			else if (item.status === 'suspended') suspended += 1;
		}
		const variants = coverageSources.reduce((sum, source) => sum + bySource[source], 0);
		const approvedTemplates = templates.filter(
			(template) => template.skillId === skill.id && template.status === 'approved'
		).length;
		return {
			skillId: skill.id,
			name: skill.name,
			examWeight: skill.examWeight,
			approvedTemplates,
			variants,
			bySource,
			suspended,
			supplied: variants >= supplied,
			covered: approvedTemplates > 0
		};
	});
	rows.sort((a, b) => b.examWeight - a.examWeight || a.name.localeCompare(b.name));

	const totalWeight = rows.reduce((sum, row) => sum + row.examWeight, 0);
	// The share is the one the publication of the course decides on, with its rules for a course
	// that has no exam weight at all.
	const shareOf = (pick: (row: SkillCoverage) => boolean) =>
		publicationCoverage(
			rows.map((row) => ({
				skillId: row.skillId,
				examWeight: row.examWeight,
				approvedTemplates: pick(row) ? 1 : 0
			})),
			threshold
		);
	const covered = shareOf((row) => row.covered);
	const coveredShare = covered.coverage;
	const bySource = emptySources();
	for (const row of rows)
		for (const source of coverageSources) bySource[source] += row.bySource[source];
	return {
		skills: rows,
		totalWeight,
		coveredShare,
		suppliedShare: shareOf((row) => row.supplied).coverage,
		threshold,
		thresholdReached: covered.reached,
		bySource
	};
}
