import { coverageReport, verdictSourceOfPrimitive, type SkillCoverage } from '@teach/core';
import { loadCoverageData } from '@teach/db';
import { finishView, readTableState, type TableSpec } from '#lib/table-query.ts';
import { requireAuthor, type AuthorDeps, type AuthorEvent } from '../author/access.ts';

export const coverageSorts = ['examWeight', 'name', 'templates', 'variants'] as const;
type CoverageSort = (typeof coverageSorts)[number];
const states = ['supplied', 'short', 'uncovered'] as const;

const coverageTable = {
	sorts: coverageSorts,
	defaultSort: { column: 'examWeight', direction: 'desc' },
	defaultPageSize: 25,
	searchLength: 80,
	filters: { state: (value: string) => states.find((state) => state === value) }
} as const satisfies TableSpec<CoverageSort, 'state'>;

const stateOf = (row: SkillCoverage): (typeof states)[number] =>
	row.supplied ? 'supplied' : row.covered ? 'short' : 'uncovered';

/**
 * The coverage report of a course: per skill the approved templates and the active check
 * variants by verdict source, and the share of the exam weight that approved templates cover.
 * The numbers of the report are those of the whole course; the table narrows only the rows.
 */
export async function loadCoverage(deps: AuthorDeps, event: AuthorEvent, courseId: string) {
	await requireAuthor(deps, event, courseId);
	const data = await loadCoverageData(deps.db, courseId);
	const report = coverageReport(
		data.skills,
		data.templates,
		data.items.map((item) => ({
			skillId: item.skillId,
			templateId: item.templateId,
			status: item.status,
			purpose: item.purpose,
			source: verdictSourceOfPrimitive(item.primitive)
		}))
	);

	const state = readTableState(event.url.searchParams, coverageTable);
	const needle = state.q.toLowerCase();
	const rows = report.skills
		.filter((row) => state.filters.state === '' || stateOf(row) === state.filters.state)
		.filter((row) => needle === '' || row.name.toLowerCase().includes(needle));
	const key: Record<CoverageSort, (row: SkillCoverage) => number | string> = {
		examWeight: (row) => row.examWeight,
		name: (row) => row.name.toLowerCase(),
		templates: (row) => row.approvedTemplates,
		variants: (row) => row.variants
	};
	const pick = key[state.sort] ?? key.examWeight;
	const sign = state.direction === 'asc' ? 1 : -1;
	rows.sort((a, b) => {
		const x = pick(a);
		const y = pick(b);
		return (x < y ? -1 : x > y ? 1 : a.name.localeCompare(b.name)) * sign;
	});
	const last = Math.max(1, Math.ceil(rows.length / state.pageSize));
	const page = Math.min(state.page, last);
	const shown = rows.slice((page - 1) * state.pageSize, page * state.pageSize);

	return {
		courseId,
		table: finishView(state, rows.length, page),
		rows: shown.map((row) => ({ ...row, state: stateOf(row) })),
		summary: {
			coveredShare: report.coveredShare,
			suppliedShare: report.suppliedShare,
			threshold: report.threshold,
			thresholdReached: report.thresholdReached,
			bySource: report.bySource,
			skills: report.skills.length,
			covered: report.skills.filter((row) => row.covered).length,
			supplied: report.skills.filter((row) => row.supplied).length,
			totalWeight: report.totalWeight
		},
		openFlags: data.openFlags
	};
}
