import type { TargetLevel } from '../learning';
import type { PolicyParams } from '../policy';
import {
	compareAttempts,
	defaultSkillContext,
	deriveSkill,
	dueAtOf,
	effectiveStatuses,
	emptyFold,
	expertiseOf,
	foldAttempt,
	isInOrder,
	makeGraph,
	type ExpertiseLevel,
	type LearnerStatus,
	type LogAttempt,
	type ReviewEvent,
	type SkillContext,
	type SkillFold,
	type SkillGraph
} from '../status';
import type { RequiresEdge } from '../status';

/** What derivation needs to know of one skill besides its log. */
export interface SkillInfo {
	id: string;
	targetLevel: TargetLevel;
	/** The skill has no deterministically checkable item. */
	selfAssessed: boolean;
	examWeight: number;
}

/** A course as one learner sees it: the graph and the settings of the learner's enrolment. */
export interface CourseSnapshot {
	skills: readonly SkillInfo[];
	/** `requires` edges. */
	edges: readonly RequiresEdge[];
	/** `YYYY-MM-DD`. */
	examDate: string | null;
	targetRetention: number | null;
}

/** A row of `skill_state`: the derived state of one skill for one learner. */
export interface SkillStateRecord {
	skillId: string;
	/** The effective status, including inference from harder skills. */
	status: LearnerStatus;
	fragile: boolean;
	expertise: ExpertiseLevel;
	stability: number | null;
	difficulty: number | null;
	dueAt: number | null;
	lastReviewAt: number | null;
	reps: number;
	lapses: number;
	/** The fold of the skill's own log, stored so that the next attempt can be applied alone. */
	counters: SkillFold;
}

export type SkillReview = ReviewEvent & { skillId: string };

export interface CourseState {
	folds: Map<string, SkillFold>;
	states: Map<string, SkillStateRecord>;
	graph: SkillGraph;
}

export const contextFor = (course: CourseSnapshot, skillId: string): SkillContext => {
	const info = course.skills.find((skill) => skill.id === skillId);
	return {
		...defaultSkillContext,
		examDate: course.examDate,
		targetRetention: course.targetRetention,
		selfAssessed: info?.selfAssessed ?? false,
		targetLevel: info?.targetLevel ?? defaultSkillContext.targetLevel
	};
};

export const courseGraph = (course: CourseSnapshot): SkillGraph =>
	makeGraph(
		course.skills.map((skill) => skill.id),
		course.edges
	);

/** The rows of `skill_state` for a set of folds. Skills with no evidence and no status get none. */
export function buildStates(
	folds: ReadonlyMap<string, SkillFold>,
	course: CourseSnapshot,
	policy: Pick<PolicyParams, 'status'>
): CourseState {
	const graph = courseGraph(course);
	const effective = effectiveStatuses(folds, graph, policy);
	const states = new Map<string, SkillStateRecord>();
	for (const skillId of graph.skills) {
		const fold = folds.get(skillId) ?? emptyFold();
		const status = effective.get(skillId)!.status;
		if (status === 'unseen' && fold.attempts === 0) continue;
		const card = fold.card;
		states.set(skillId, {
			skillId,
			status,
			fragile: fold.fragile,
			expertise: expertiseOf(graph, effective, skillId, fold),
			stability: card ? card.stability : null,
			difficulty: card ? card.difficulty : null,
			dueAt: status === 'provisional' && fold.status !== 'provisional' ? null : dueAtOf(fold),
			lastReviewAt: card ? card.lastReview : null,
			reps: card ? card.reps : 0,
			lapses: card ? card.lapses : 0,
			counters: fold
		});
	}
	return { folds: new Map(folds), states, graph };
}

export interface Recomputed extends CourseState {
	reviews: SkillReview[];
}

/**
 * Rebuilds the derived state of a learner in a course from the whole log. Status derivation is a
 * function of the log, the policy and the course settings only: nothing of the game layer, the
 * stored state or the order of the array enters. Attempts of skills outside the course are ignored.
 */
export function recomputeCourse(
	log: readonly LogAttempt[],
	course: CourseSnapshot,
	policy: PolicyParams
): Recomputed {
	const bySkill = new Map<string, LogAttempt[]>();
	for (const a of log) {
		const list = bySkill.get(a.skillId);
		if (list) list.push(a);
		else bySkill.set(a.skillId, [a]);
	}
	const folds = new Map<string, SkillFold>();
	const reviews: SkillReview[] = [];
	for (const skill of course.skills) {
		const attempts = bySkill.get(skill.id);
		if (!attempts) continue;
		const derived = deriveSkill(attempts, policy, contextFor(course, skill.id));
		folds.set(skill.id, derived.fold);
		for (const review of derived.reviews) reviews.push({ ...review, skillId: skill.id });
	}
	reviews.sort((a, b) => a.reviewedAt - b.reviewedAt || (a.attemptId < b.attemptId ? -1 : 1));
	return { ...buildStates(folds, course, policy), reviews };
}

export interface Applied extends CourseState {
	/** The review this attempt produced, when it came in order and was a scheduled check. */
	review: SkillReview | null;
	/**
	 * Set when the attempt sorted before the last one folded for its skill, so that the skill was
	 * rebuilt from its log: all reviews of that skill, which replace the stored ones.
	 */
	rebuilt: SkillReview[] | null;
}

/**
 * The incremental update: folds one resolved attempt into the stored folds. It always agrees with
 * `recomputeCourse` over the whole log. When the attempt does not sort after the last one folded
 * for its skill (a verdict that resolved late, an appeal that corrected an old outcome) the skill
 * is rebuilt from `skillLog`, which must then contain the attempt.
 */
export function applyAttempt(input: {
	folds: ReadonlyMap<string, SkillFold>;
	attempt: LogAttempt;
	course: CourseSnapshot;
	policy: PolicyParams;
	skillLog: () => readonly LogAttempt[];
}): Applied {
	const { attempt, course, policy } = input;
	const context = contextFor(course, attempt.skillId);
	const folds = new Map(input.folds);
	const current = folds.get(attempt.skillId) ?? emptyFold();
	let review: SkillReview | null = null;
	let rebuilt: SkillReview[] | null = null;
	if (isInOrder(current, attempt)) {
		const folded = foldAttempt(current, attempt, policy, context);
		folds.set(attempt.skillId, folded.fold);
		if (folded.review) review = { ...folded.review, skillId: attempt.skillId };
	} else {
		const derived = deriveSkill([...input.skillLog()].sort(compareAttempts), policy, context);
		folds.set(attempt.skillId, derived.fold);
		rebuilt = derived.reviews.map((r) => ({ ...r, skillId: attempt.skillId }));
	}
	return { ...buildStates(folds, course, policy), review, rebuilt };
}

/** JSON with the keys of every object in order: a stored `jsonb` value does not keep its key order. */
export function canonicalJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
	if (value !== null && typeof value === 'object') {
		const entries = Object.entries(value as Record<string, unknown>)
			.filter(([, v]) => v !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
	}
	return JSON.stringify(value) ?? 'null';
}

/** Two rows of `skill_state` hold the same state, whatever the order of their keys. */
export const sameState = (a: SkillStateRecord, b: SkillStateRecord): boolean =>
	canonicalJson(a) === canonicalJson(b);

export type StateDifference =
	| { skillId: string; kind: 'missing'; expected: SkillStateRecord }
	| { skillId: string; kind: 'extra'; stored: SkillStateRecord }
	| { skillId: string; kind: 'changed'; fields: string[] };

const comparedFields = [
	'status',
	'fragile',
	'expertise',
	'stability',
	'difficulty',
	'dueAt',
	'lastReviewAt',
	'reps',
	'lapses'
] as const;

/**
 * Differences between stored rows and a rebuild, as the nightly consistency check reports them.
 * It reports and does not repair.
 */
export function diffStates(
	stored: ReadonlyMap<string, SkillStateRecord>,
	rebuilt: ReadonlyMap<string, SkillStateRecord>
): StateDifference[] {
	const differences: StateDifference[] = [];
	for (const [skillId, expected] of rebuilt) {
		const have = stored.get(skillId);
		if (!have) {
			differences.push({ skillId, kind: 'missing', expected });
			continue;
		}
		const fields: string[] = comparedFields.filter((field) => have[field] !== expected[field]);
		if (canonicalJson(have.counters) !== canonicalJson(expected.counters)) fields.push('counters');
		if (fields.length > 0) differences.push({ skillId, kind: 'changed', fields });
	}
	for (const [skillId, have] of stored) {
		if (!rebuilt.has(skillId)) differences.push({ skillId, kind: 'extra', stored: have });
	}
	return differences.sort((a, b) => (a.skillId < b.skillId ? -1 : 1));
}

export interface PolicyComparison {
	skillId: string;
	before: LearnerStatus;
	after: LearnerStatus;
}

/**
 * Both versions of a policy on the same log: the skills whose status differs. A policy change
 * creates a new version; status is recomputed under it and this shows what moved.
 */
export function comparePolicies(
	log: readonly LogAttempt[],
	course: CourseSnapshot,
	before: PolicyParams,
	after: PolicyParams
): PolicyComparison[] {
	const a = recomputeCourse(log, course, before).states;
	const b = recomputeCourse(log, course, after).states;
	const moved: PolicyComparison[] = [];
	for (const skill of course.skills) {
		const was = a.get(skill.id)?.status ?? 'unseen';
		const now = b.get(skill.id)?.status ?? 'unseen';
		if (was !== now) moved.push({ skillId: skill.id, before: was, after: now });
	}
	return moved;
}

/** The folds of stored rows, for `applyAttempt`. */
export function foldsOf(records: Iterable<SkillStateRecord>): Map<string, SkillFold> {
	const folds = new Map<string, SkillFold>();
	for (const record of records) folds.set(record.skillId, record.counters);
	return folds;
}
