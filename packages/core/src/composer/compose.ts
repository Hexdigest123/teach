import type { PolicyParams } from '../policy';
import {
	DAY_MS,
	dayStart,
	predictedRecall,
	scheduleParams,
	type ScheduleParams
} from '../schedule';
import type { CourseSnapshot, SkillStateRecord } from '../recompute';
import { courseGraph } from '../recompute';
import {
	canIntroduce,
	depths,
	type EffectiveSkill,
	type LearnerStatus,
	type SkillGraph
} from '../status';
import { orderChecks } from './order';
import {
	defaultTimes,
	type ComposerSkill,
	type ComposerTimes,
	type PlanTask,
	type SessionPlan,
	type TaskReason
} from './types';

export interface ComposeInput {
	/** The time of the session in milliseconds. */
	now: number;
	policy: PolicyParams;
	skills: readonly ComposerSkill[];
	graph: SkillGraph;
	/** `YYYY-MM-DD`: ranks by predicted recall on that day. */
	examDate?: string | null;
	targetRetention?: number | null;
	/** The learner's time budget; the policy's default when absent. */
	budgetMinutes?: number;
	/** Skills the learner chose to introduce although their prerequisites are not met. */
	overrides?: ReadonlySet<string>;
	times?: Partial<ComposerTimes>;
}

const isReviewStatus = (status: LearnerStatus) =>
	status === 'provisional' || status === 'consolidating' || status === 'mastered';

/**
 * A skill is due for a check: a provisional one awaits its confirmation, the others their date.
 * Every provisional skill is due, one inferred from a harder skill as well as one probed: an
 * inferred skill has no attempt of its own, and its first check is its confirmation.
 */
export function isDue(skill: ComposerSkill, now: number): boolean {
	if (!skill.available) return false;
	if (skill.status === 'provisional') return true;
	if (skill.status !== 'consolidating' && skill.status !== 'mastered') return false;
	return skill.fragileOwed > 0 || skill.dueAt === null || skill.dueAt <= now;
}

interface Ranked {
	skill: ComposerSkill;
	reason: TaskReason;
	score: number;
}

/**
 * Rank of a due skill. Without an exam date: how overdue it is, as a share of its interval,
 * times the exam weight. With one: the exam weight times the chance of having forgotten it by
 * the exam day. Confirmation checks of provisional skills come first: they gate the status.
 */
function rankDue(skill: ComposerSkill, now: number, params: ScheduleParams): Ranked {
	const weight = Math.max(skill.examWeight, 0.01);
	const reason: TaskReason =
		skill.status === 'provisional' ? 'confirmation' : skill.fragileOwed > 0 ? 'fragile' : 'due';
	let score: number;
	if (params.examDate !== null) {
		const recall = predictedRecall(skill.card, dayStart(params.examDate));
		score = weight * (1 - recall);
	} else {
		const overdue =
			skill.card && skill.dueAt !== null
				? Math.max(0, now - skill.dueAt) / DAY_MS / Math.max(1, skill.card.scheduledDays)
				: 1;
		score = weight * (1 + overdue);
	}
	return { skill, reason, score };
}

const rankOrder = (a: Ranked, b: Ranked): number => {
	const confirmation = Number(b.reason === 'confirmation') - Number(a.reason === 'confirmation');
	if (confirmation !== 0) return confirmation;
	if (b.score !== a.score) return b.score - a.score;
	return a.skill.id < b.skill.id ? -1 : a.skill.id > b.skill.id ? 1 : 0;
};

/**
 * Composes a session from docs/03-learning-design.md.
 *
 * 1. Collect the due skills, ranked as above.
 * 2. Fill the session with checks until the budget is used or the due list is empty.
 * 3. Add introductions only if the whole due list fits within `introduce_only_if_due_within` of
 *    the budget; they take at most `new_skills_max_share` of it, except that a session with
 *    nothing due and no block within the share takes one block that fits the budget, so that a
 *    short daily budget still learns something. The frontier is the skills
 *    already started, then unseen skills whose prerequisites are at least provisional (or that
 *    the learner overrode), by exam weight and then by depth in the graph.
 * 4. Order the checks: confusable skills side by side, no two equal neighbours. Checks come
 *    first, then each introduction block with its practice tasks, which stay together (the
 *    blocked start).
 * 5. Checks carry `hideTopic`: the topic name appears with the verdict.
 */
export function composeSession(input: ComposeInput): SessionPlan {
	const { policy, now } = input;
	const times: ComposerTimes = { ...defaultTimes, ...input.times };
	const budget = input.budgetMinutes ?? policy.session.default_minutes;
	const params = scheduleParams(policy, {
		examDate: input.examDate ?? null,
		targetRetention: input.targetRetention ?? null
	});
	const checkMinutes = (skill: ComposerSkill) => skill.minutesPerTask ?? times.checkMinutes;

	const due = input.skills.filter((skill) => isDue(skill, now));
	const ranked = due.map((skill) => rankDue(skill, now, params)).sort(rankOrder);
	const dueMinutes = ranked.reduce((sum, entry) => sum + checkMinutes(entry.skill), 0);

	let used = 0;
	const checks: Ranked[] = [];
	for (const entry of ranked) {
		const minutes = checkMinutes(entry.skill);
		if (used + minutes > budget) continue;
		checks.push(entry);
		used += minutes;
	}

	const confusable = new Map<string, readonly string[]>(
		input.skills.map((skill) => [skill.id, skill.confusableWith])
	);
	const checkTasks: PlanTask[] = orderChecks(
		checks.map((entry): PlanTask => ({
			kind: 'check',
			skillId: entry.skill.id,
			minutes: checkMinutes(entry.skill),
			reason: entry.reason,
			hideTopic: true
		})),
		confusable
	);

	const introduced: string[] = [];
	const continued: string[] = [];
	const blocks: PlanTask[][] = [];
	const held = dueMinutes > policy.session.introduce_only_if_due_within * budget;
	if (!held) {
		const statuses = new Map<string, EffectiveSkill>(
			input.skills.map((skill) => [skill.id, { status: skill.status, inferred: false }])
		);
		const frontier = input.skills
			.filter(
				(skill) =>
					skill.available &&
					(skill.status === 'learning' ||
						canIntroduce(input.graph, statuses, skill.id, input.overrides))
			)
			.sort((a, b) => {
				const started = Number(b.status === 'learning') - Number(a.status === 'learning');
				if (started !== 0) return started;
				if (b.examWeight !== a.examWeight) return b.examWeight - a.examWeight;
				if (a.depth !== b.depth) return a.depth - b.depth;
				return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
			});
		const blockOf = (skill: ComposerSkill): PlanTask[] => {
			const practice = Array.from(
				{ length: Math.max(1, Math.min(3, times.practiceTasks)) },
				(): PlanTask => ({
					kind: 'practice',
					skillId: skill.id,
					minutes: times.practiceMinutes,
					reason: skill.status === 'learning' ? 'continue' : 'new',
					hideTopic: false
				})
			);
			return skill.status === 'learning'
				? practice
				: [
						{
							kind: 'introduce',
							skillId: skill.id,
							minutes: times.introduceMinutes[skill.expertise],
							reason: 'new',
							expertise: skill.expertise,
							hideTopic: false
						},
						...practice
					];
		};
		const minutesOf = (block: PlanTask[]) => block.reduce((sum, task) => sum + task.minutes, 0);
		const take = (skill: ComposerSkill, block: PlanTask[]) => {
			used += minutesOf(block);
			blocks.push(block);
			(skill.status === 'learning' ? continued : introduced).push(skill.id);
		};
		let allowance = Math.min(policy.session.new_skills_max_share * budget, budget - used);
		for (const skill of frontier) {
			const block = blockOf(skill);
			if (minutesOf(block) > allowance + 1e-9) continue;
			allowance -= minutesOf(block);
			take(skill, block);
		}
		// A budget so small that no block fits within the share would never teach anything new.
		// When nothing is due either, the session takes the first block that fits the whole budget.
		if (checks.length === 0 && blocks.length === 0) {
			for (const skill of frontier) {
				const block = blockOf(skill);
				if (minutesOf(block) > budget + 1e-9) continue;
				take(skill, block);
				break;
			}
		}
	}

	const tasks = [...checkTasks, ...blocks.flat()];
	return {
		schema_version: 1,
		tasks,
		minutes: tasks.reduce((sum, task) => sum + task.minutes, 0),
		budgetMinutes: budget,
		due: { count: ranked.length, minutes: dueMinutes, deferred: ranked.length - checks.length },
		introduced,
		continued,
		introductionsHeld: held
	};
}

/**
 * The composer's view of a course: the stored states of one learner joined with the skills of the
 * course. `available` names the skills that have approved items.
 */
export function composerSkills(input: {
	course: CourseSnapshot;
	states: ReadonlyMap<string, SkillStateRecord>;
	available: ReadonlySet<string>;
	/** Undirected `confusable` pairs. */
	confusable: readonly { a: string; b: string }[];
	/** Minutes per check by skill, where the learner's own times are known. */
	minutesPerTask?: ReadonlyMap<string, number>;
}): ComposerSkill[] {
	const graph = courseGraph(input.course);
	const depth = depths(graph);
	const joined = new Map<string, string[]>();
	for (const { a, b } of input.confusable) {
		joined.set(a, [...(joined.get(a) ?? []), b]);
		joined.set(b, [...(joined.get(b) ?? []), a]);
	}
	return input.course.skills.map((skill) => {
		const state = input.states.get(skill.id);
		const minutes = input.minutesPerTask?.get(skill.id);
		return {
			id: skill.id,
			examWeight: skill.examWeight,
			depth: depth.get(skill.id) ?? 0,
			status: state?.status ?? 'unseen',
			dueAt: state?.dueAt ?? null,
			card: state?.counters.card ?? null,
			fragileOwed: state?.counters.fragileOwed ?? 0,
			expertise: state?.expertise ?? 'novice',
			available: input.available.has(skill.id),
			confusableWith: joined.get(skill.id) ?? [],
			...(minutes === undefined ? {} : { minutesPerTask: minutes })
		};
	});
}

/** Skills that are in review, for callers that count the backlog. */
export const backlogOf = (skills: readonly ComposerSkill[], now: number): ComposerSkill[] =>
	skills.filter((skill) => isReviewStatus(skill.status) && isDue(skill, now));
