import { error } from '@sveltejs/kit';
import {
	attemptModes,
	attemptOutcomes,
	calibrationGap,
	delayedAccuracy,
	learnerStatuses,
	makeGraph,
	outcomeSources,
	variantAccuracy,
	type CountedChecks,
	type LearnerStatus,
	type LogAttempt,
	type OutcomeSource,
	type PolicyParams,
	type SkillFold
} from '@teach/core';
import {
	getEnrollmentSettings,
	getPolicy,
	listSkillEdges,
	listSkillStates,
	listSkills,
	loadCourseSnapshot,
	loadSkillLog,
	type Db,
	type SkillEdgeRow
} from '@teach/db';
import { finishView, readTableState, type TableView } from '#lib/table-query.ts';
import { requireMember, isId, type CourseAccess, type CourseEvent } from '../courses/access.ts';
import { daysUntil } from '../courses/dates.ts';
import { assembleSkills, groupStages, statusCounts, type SkillView } from './assemble.ts';
import { buildForecast } from './forecast.ts';
import type {
	CourseHead,
	HistoryRow,
	Number3,
	ProgressData,
	SkillPageData,
	ThreeNumbers
} from './types.ts';
import { mayPractiseSkill } from '../study/lesson.ts';
import { unmetRules } from './unmet.ts';

export interface ProgressDeps {
	db: Db;
	now?: () => Date;
}

const now = (deps: ProgressDeps): Date => (deps.now ?? (() => new Date()))();

/** What counts as a check taken for the numbers is decided in `core`; this only passes the log. */
export function threeNumbers(log: readonly LogAttempt[], counted: CountedChecks): ThreeNumbers {
	const plain = (ratio: { value: number | null; n: number }): Number3 => ({
		value: ratio.value,
		n: ratio.n
	});
	return {
		delayed: plain(delayedAccuracy(log, counted)),
		variants: plain(variantAccuracy(log, counted)),
		calibration: plain(calibrationGap(log, counted))
	};
}

interface LearnerCourse {
	access: CourseAccess;
	head: CourseHead;
	skills: SkillView[];
	log: LogAttempt[];
	/** The course's policy, and which checks count for the three numbers under it. */
	policy: PolicyParams;
	counted: CountedChecks;
	today: Date;
	folds: Map<string, { fold: SkillFold; policyVersion: number }>;
	dueAt: (Date | null)[];
	edges: SkillEdgeRow[];
}

/** The signed-in person's view of the skills of a course: derived state, graph and log. */
async function loadLearnerCourse(
	deps: ProgressDeps,
	event: CourseEvent,
	courseId: string
): Promise<LearnerCourse> {
	const access = await requireMember(deps.db, event, courseId);
	const { user, membership } = access;
	const moment = now(deps);
	const [policyRow, enrolment, rows, states, edges, snapshot, rawLog] = await Promise.all([
		getPolicy(deps.db, membership.course.policyVersion),
		getEnrollmentSettings(deps.db, user.id, courseId),
		listSkills(deps.db, courseId, { status: 'approved' }),
		listSkillStates(deps.db, user.id, courseId),
		listSkillEdges(deps.db, courseId),
		loadCourseSnapshot(deps.db, courseId),
		loadSkillLog(deps.db, { userId: user.id, courseId })
	]);
	if (!policyRow) error(500, 'The policy of the course is missing');
	const policy = policyRow.params as PolicyParams;
	const approved = new Set(rows.map((row) => row.id));
	const log = rawLog.filter((attempt) => approved.has(attempt.skillId));
	const selfAssessed = new Map(snapshot.skills.map((entry) => [entry.id, entry.selfAssessed]));
	const sources = new Map<string, Set<OutcomeSource>>();
	for (const attempt of log) {
		if (attempt.outcomeSource === null) continue;
		const set = sources.get(attempt.skillId) ?? new Set<OutcomeSource>();
		set.add(attempt.outcomeSource);
		sources.set(attempt.skillId, set);
	}
	const skills = assembleSkills({
		skills: rows.map((row) => ({
			id: row.id,
			slug: row.slug,
			name: row.name,
			kind: row.kind,
			examWeight: row.examWeight,
			selfAssessed: selfAssessed.get(row.id) ?? true
		})),
		states: new Map(states.map((state) => [state.skillId, state])),
		edges: edges.filter((edge) => edge.type === 'requires'),
		sources,
		now: moment,
		timeZone: user.timeZone
	});
	return {
		access,
		head: {
			id: membership.course.id,
			title: membership.course.title,
			accent: enrolment.accent,
			examDate: enrolment.examDate,
			daysRemaining: daysUntil(enrolment.examDate, moment, user.timeZone)
		},
		skills,
		log,
		policy,
		counted: {
			policy,
			selfAssessed: new Set(
				snapshot.skills.filter((entry) => entry.selfAssessed).map((entry) => entry.id)
			)
		},
		today: moment,
		folds: new Map(
			states.map((state) => [
				state.skillId,
				{ fold: state.counters, policyVersion: state.policyVersion }
			])
		),
		edges,
		dueAt: states.filter((state) => approved.has(state.skillId)).map((state) => state.dueAt)
	};
}

/** The progress screen: the three numbers, the counts per status and the workload forecast. */
export async function loadProgress(
	deps: ProgressDeps,
	event: CourseEvent,
	courseId: string
): Promise<ProgressData> {
	const learner = await loadLearnerCourse(deps, event, courseId);
	const { user } = learner.access;
	const enrolment = await getEnrollmentSettings(deps.db, user.id, courseId);
	return {
		course: learner.head,
		skillCount: learner.skills.length,
		counts: statusCounts(learner.skills),
		fragile: learner.skills.filter((skill) => skill.fragile).length,
		selfAssessed: learner.skills.filter((skill) => skill.selfAssessed).length,
		numbers: threeNumbers(learner.log, learner.counted),
		forecast: buildForecast({
			dueAt: learner.dueAt,
			now: learner.today,
			timeZone: user.timeZone,
			examDate: learner.head.examDate
		}),
		minutesPerDay: enrolment.dailyMinutes
	};
}

const historyTable = {
	sorts: ['time'] as const,
	defaultSort: { column: 'time' as const, direction: 'desc' as const },
	filters: {
		mode: (value: string) => attemptModes.find((mode) => mode === value) ?? undefined,
		outcome: (value: string) => attemptOutcomes.find((outcome) => outcome === value) ?? undefined
	},
	pageSizes: [10, 25, 50],
	defaultPageSize: 10
};

const statusOrder = new Map<LearnerStatus, number>(learnerStatuses.map((status, i) => [status, i]));

export const skillViews = ['path', 'list', 'map'] as const;
export type SkillViewKind = (typeof skillViews)[number];

const skillTable = {
	sorts: ['name', 'status', 'weight', 'due'] as const,
	defaultSort: { column: 'name' as const, direction: 'asc' as const },
	filters: {
		status: (value: string) => learnerStatuses.find((status) => status === value) ?? undefined,
		source: (value: string) => outcomeSources.find((source) => source === value) ?? undefined
	},
	pageSizes: [10, 25, 50, 100],
	defaultPageSize: 25
};

export interface SkillsData {
	course: CourseHead;
	view: SkillViewKind;
	/** Every skill: the path and the map draw all of them. */
	skills: SkillView[];
	stages: { stage: number; skills: SkillView[] }[];
	edges: SkillEdgeRow[];
	/** The rows of the list view for the page the address asks for. */
	rows: SkillView[];
	table: TableView;
	counts: Record<LearnerStatus, number>;
}

export async function loadSkills(
	deps: ProgressDeps,
	event: CourseEvent,
	courseId: string,
	view: SkillViewKind
): Promise<SkillsData> {
	const learner = await loadLearnerCourse(deps, event, courseId);
	const state = readTableState(event.url.searchParams, skillTable);
	const ids = new Set(learner.skills.map((skill) => skill.id));

	const q = state.q.toLowerCase();
	const matching = learner.skills.filter(
		(skill) =>
			(q === '' || skill.name.toLowerCase().includes(q)) &&
			(state.filters.status === '' || skill.status === state.filters.status) &&
			(state.filters.source === '' || skill.sources.includes(state.filters.source as OutcomeSource))
	);
	const sign = state.direction === 'asc' ? 1 : -1;
	const dueTime = (skill: SkillView) => (skill.dueAt === null ? Infinity : Date.parse(skill.dueAt));
	const compare = (a: SkillView, b: SkillView): number => {
		switch (state.sort) {
			case 'status':
				return (statusOrder.get(a.status)! - statusOrder.get(b.status)!) * sign;
			case 'weight':
				return (a.examWeight - b.examWeight) * sign;
			case 'due': {
				const [x, y] = [dueTime(a), dueTime(b)];
				return x === y ? 0 : x < y ? -sign : sign;
			}
			default:
				return a.name.localeCompare(b.name) * sign;
		}
	};
	const sorted = [...matching].sort((a, b) => compare(a, b) || a.name.localeCompare(b.name));
	const last = Math.max(1, Math.ceil(sorted.length / state.pageSize));
	const page = Math.min(state.page, last);
	return {
		course: learner.head,
		view,
		skills: learner.skills,
		stages: groupStages(learner.skills),
		edges: learner.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)),
		rows: sorted.slice((page - 1) * state.pageSize, page * state.pageSize),
		table: finishView(state, sorted.length, page),
		counts: statusCounts(learner.skills)
	};
}

/** One skill: its status and the rule still unmet, the three numbers on it and its history. */
export async function loadSkillPage(
	deps: ProgressDeps,
	event: CourseEvent,
	courseId: string,
	skillId: string
): Promise<SkillPageData> {
	if (!isId(skillId)) error(404, 'Not found');
	const learner = await loadLearnerCourse(deps, event, courseId);
	const skill = learner.skills.find((candidate) => candidate.id === skillId);
	if (skill === undefined) error(404, 'Not found');

	// Stored states stand under the course's policy: a reader rebuilds any other first.
	const stored = learner.folds.get(skillId);
	const params = learner.policy;
	const fold = stored?.fold;
	const unmet =
		fold === undefined
			? skill.status === 'unseen'
				? [{ code: 'introduce' as const }]
				: []
			: unmetRules(fold, skill.status, params, { examDate: learner.head.examDate });

	const own = learner.log.filter((attempt) => attempt.skillId === skillId);
	const table = readTableState(event.url.searchParams, historyTable);
	const needle = table.q.toLowerCase();
	const matching = own.filter(
		(attempt) =>
			(table.filters.mode === '' || attempt.mode === table.filters.mode) &&
			(table.filters.outcome === '' || attempt.outcome === table.filters.outcome) &&
			(needle === '' ||
				attempt.mode.includes(needle) ||
				attempt.outcome.includes(needle) ||
				(attempt.outcomeSource ?? '').includes(needle))
	);
	// The log is in the order of time; the newest first is the default.
	const ordered = table.direction === 'desc' ? [...matching].reverse() : matching;
	const last = Math.max(1, Math.ceil(ordered.length / table.pageSize));
	const page = Math.min(table.page, last);
	const history: HistoryRow[] = ordered
		.slice((page - 1) * table.pageSize, page * table.pageSize)
		.map((attempt) => ({
			id: attempt.id,
			at: attempt.submittedAt.toISOString(),
			mode: attempt.mode,
			outcome: attempt.outcome,
			source: attempt.outcomeSource,
			confidence: attempt.confidence,
			hintRung: attempt.hintRung
		}));

	const graph = makeGraph(
		learner.skills.map((entry) => entry.id),
		learner.edges.filter((edge) => edge.type === 'requires')
	);
	const byId = new Map(learner.skills.map((entry) => [entry.id, entry]));
	const named = (ids: readonly string[]) =>
		ids.flatMap((id) => {
			const other = byId.get(id);
			return other === undefined ? [] : [{ id, name: other.name, status: other.status }];
		});
	const needs = named(graph.prerequisites.get(skillId) ?? []);
	return {
		course: learner.head,
		skill,
		unmet,
		numbers: threeNumbers(own, learner.counted),
		history,
		historyTable: finishView(table, ordered.length, page),
		needs,
		unlocks: named(graph.dependants.get(skillId) ?? []),
		confusable: named(
			learner.edges
				.filter(
					(edge) => edge.type === 'confusable' && (edge.from === skillId || edge.to === skillId)
				)
				.map((edge) => (edge.from === skillId ? edge.to : edge.from))
		),
		canPractise: await mayPractiseSkill(deps.db, learner.access.user, courseId, skillId)
	};
}
