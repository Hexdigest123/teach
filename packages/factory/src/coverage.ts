import {
	DEFAULT_PUBLICATION_THRESHOLD,
	SUPPLIED_VARIANTS,
	publicationCoverage,
	type PublicationCoverage
} from '@teach/core';
import { activateCourse, coverageInputs, factorySkills, variantCounts, type Db } from '@teach/db';

export interface CoverageRow {
	skillId: string;
	slug: string;
	name: string;
	examWeight: number;
	/** Approved check templates whose primary skill this is. */
	approvedTemplates: number;
	/** Active variants of those templates. */
	variants: number;
	/** At least `SUPPLIED_VARIANTS` variants: the learner is not left without a fresh task. */
	supplied: boolean;
}

export interface CoverageReport {
	rows: CoverageRow[];
	publication: PublicationCoverage;
	/** Approved check templates with fewer than `SUPPLIED_VARIANTS` variants: they appear here until they have them. */
	shortTemplates: { templateId: string; skillId: string; variants: number }[];
	/** Skills with an approved template that are supplied, as a share of the skills with one. */
	suppliedShare: number;
}

/**
 * The coverage report of docs/06: for every approved skill the approved check templates and
 * their variants, which skills are supplied, which templates are short, and whether the share of
 * the exam weight that approved templates cover has reached the publication threshold.
 */
export async function coverageReport(
	db: Db,
	courseId: string,
	threshold: number = DEFAULT_PUBLICATION_THRESHOLD
): Promise<CoverageReport> {
	const [skills, inputs, counts] = await Promise.all([
		factorySkills(db, courseId),
		coverageInputs(db, courseId),
		variantCounts(db, courseId)
	]);
	const approved = new Map(inputs.map((input) => [input.skillId, input.approvedTemplates]));
	const rows: CoverageRow[] = skills.map((skill) => {
		const variants = counts
			.filter((count) => count.skillId === skill.id)
			.reduce((sum, count) => sum + count.items, 0);
		return {
			skillId: skill.id,
			slug: skill.slug,
			name: skill.name,
			examWeight: skill.examWeight,
			approvedTemplates: approved.get(skill.id) ?? 0,
			variants,
			supplied: variants >= SUPPLIED_VARIANTS
		};
	});
	const covered = rows.filter((row) => row.approvedTemplates > 0);
	return {
		rows,
		publication: publicationCoverage(inputs, threshold),
		shortTemplates: counts
			.filter((count) => count.items < SUPPLIED_VARIANTS)
			.map((count) => ({
				templateId: count.templateId,
				skillId: count.skillId,
				variants: count.items
			})),
		suppliedShare:
			covered.length === 0 ? 0 : covered.filter((row) => row.supplied).length / covered.length
	};
}

/**
 * Whether the course may be published, and publishes it: a course in processing or review
 * becomes active once the threshold is reached. Safe to call after every approval.
 */
export async function evaluatePublication(
	db: Db,
	courseId: string,
	options: { threshold?: number; activate?: boolean } = {}
): Promise<PublicationCoverage & { activated: boolean }> {
	const publication = publicationCoverage(
		await coverageInputs(db, courseId),
		options.threshold ?? DEFAULT_PUBLICATION_THRESHOLD
	);
	const activated =
		publication.reached && options.activate !== false ? await activateCourse(db, courseId) : false;
	return { ...publication, activated };
}
