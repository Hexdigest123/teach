import {
	applyAttempt,
	dayInZone,
	deriveSkill,
	diffStates,
	foldsOf,
	gradeOf,
	isInOrder,
	recomputeCourse,
	sameState,
	type CourseSnapshot,
	type LogAttempt,
	type PolicyParams,
	type RequiresEdge,
	type SkillFold,
	type SkillReview,
	type SkillStateRecord,
	type StateDifference
} from '@teach/core';
import { and, asc, eq, inArray, isNotNull, isNull, lte, ne, notInArray, sql } from 'drizzle-orm';
import type { Db, Executor } from '../client';
import {
	attempt,
	course,
	item,
	itemSkill,
	itemTemplate,
	reviewLog,
	skill,
	skillState,
	user
} from '../schema';
import { findAttempt, resolveAttempt, type ResolvedAttempt } from './attempt';
import { courseSettingsFor } from './enrollment';
import { LearningError } from './learning-error';
import { getPolicy } from './policy';

export type SkillStateRow = typeof skillState.$inferSelect;
export type ReviewLogRow = typeof reviewLog.$inferSelect;

/** Settings of the learner's enrolment and the graph, which the derivation needs besides the log. */
export interface CourseSettings {
	/** `requires` edges of the skill graph; none until the graph tables exist. */
	edges?: readonly RequiresEdge[];
	/** `YYYY-MM-DD`. */
	examDate?: string | null;
	targetRetention?: number | null;
}

const toRecord = (row: SkillStateRow): SkillStateRecord => ({
	skillId: row.skillId,
	status: row.status,
	fragile: row.fragile,
	expertise: row.expertise,
	stability: row.stability,
	difficulty: row.difficulty,
	dueAt: row.dueAt ? row.dueAt.getTime() : null,
	lastReviewAt: row.lastReviewAt ? row.lastReviewAt.getTime() : null,
	reps: row.reps,
	lapses: row.lapses,
	counters: row.counters
});

const fromRecord = (
	userId: string,
	courseId: string,
	policyVersion: number,
	record: SkillStateRecord
): typeof skillState.$inferInsert => ({
	userId,
	courseId,
	skillId: record.skillId,
	status: record.status,
	fragile: record.fragile,
	expertise: record.expertise,
	stability: record.stability,
	difficulty: record.difficulty,
	dueAt: record.dueAt === null ? null : new Date(record.dueAt),
	lastReviewAt: record.lastReviewAt === null ? null : new Date(record.lastReviewAt),
	reps: record.reps,
	lapses: record.lapses,
	counters: record.counters,
	policyVersion
});

/** The stored rows of one learner in one course, as they are, whatever policy they stand under. */
async function selectSkillStates(
	db: Executor,
	userId: string,
	courseId: string
): Promise<SkillStateRow[]> {
	return db
		.select()
		.from(skillState)
		.where(and(eq(skillState.userId, userId), eq(skillState.courseId, courseId)))
		.orderBy(asc(skillState.skillId));
}

/** The policy version the learners of a course are judged under. */
export async function coursePolicyVersion(db: Executor, courseId: string): Promise<number> {
	const [row] = await db
		.select({ policyVersion: course.policyVersion })
		.from(course)
		.where(eq(course.id, courseId))
		.limit(1);
	if (!row) throw new LearningError('not_found', 'course not found');
	return row.policyVersion;
}

/**
 * The states of one learner in one course. Rows that stand under another policy version than the
 * course's (after a change of the course's policy) are rebuilt from the log first, with the
 * learner's enrolment settings and the graph, so that no reader sees a state of an old policy.
 */
export async function listSkillStates(
	db: Executor,
	userId: string,
	courseId: string
): Promise<SkillStateRow[]> {
	const rows = await selectSkillStates(db, userId, courseId);
	if (rows.length === 0) return rows;
	const version = await coursePolicyVersion(db, courseId);
	if (rows.every((row) => row.policyVersion === version)) return rows;
	await rebuildSkillStates(db, {
		userId,
		courseId,
		settings: await courseSettingsFor(db, userId, courseId),
		policyVersion: version
	});
	return selectSkillStates(db, userId, courseId);
}

/**
 * Rebuilds, for every learner and course, the skill states that stand under another policy version
 * than the course's (as `listSkillStates` does for one learner), so that a query reading
 * `skill_state` across learners reads current rows. Returns the number of learner-course pairs
 * rebuilt.
 */
export async function rebuildStaleSkillStates(db: Executor): Promise<number> {
	const stale = await db
		.selectDistinct({ userId: skillState.userId, courseId: skillState.courseId })
		.from(skillState)
		.innerJoin(course, eq(course.id, skillState.courseId))
		.where(and(isNull(course.deletedAt), ne(skillState.policyVersion, course.policyVersion)));
	for (const { userId, courseId } of stale) await listSkillStates(db, userId, courseId);
	return stale.length;
}

export async function findSkillState(
	db: Executor,
	userId: string,
	skillId: string
): Promise<SkillStateRow | undefined> {
	const [row] = await db
		.select()
		.from(skillState)
		.where(and(eq(skillState.userId, userId), eq(skillState.skillId, skillId)))
		.limit(1);
	return row;
}

/** What is due: reviewable skills whose date is at or before `until`, soonest first. */
export async function listDueSkillStates(
	db: Executor,
	userId: string,
	courseId: string,
	until: Date,
	limit = 200
): Promise<SkillStateRow[]> {
	// Rebuilds rows of another policy version first, like every reader.
	await listSkillStates(db, userId, courseId);
	return db
		.select()
		.from(skillState)
		.where(
			and(
				eq(skillState.userId, userId),
				eq(skillState.courseId, courseId),
				isNotNull(skillState.dueAt),
				lte(skillState.dueAt, until)
			)
		)
		.orderBy(asc(skillState.dueAt), asc(skillState.skillId))
		.limit(limit);
}

export async function listReviewLog(
	db: Executor,
	userId: string,
	skillId: string
): Promise<ReviewLogRow[]> {
	return db
		.select()
		.from(reviewLog)
		.where(and(eq(reviewLog.userId, userId), eq(reviewLog.skillId, skillId)))
		.orderBy(asc(reviewLog.reviewedAt), asc(reviewLog.attemptId));
}

/**
 * The skills of a course for derivation. A skill is self-assessed when it has no item judged by a
 * deterministic checker (a checker primitive other than a rubric); only then do `ai+self`
 * verdicts count. Retired skills stay out.
 */
export async function loadCourseSnapshot(
	db: Executor,
	courseId: string,
	settings: CourseSettings = {}
): Promise<CourseSnapshot> {
	const skills = await db
		.select({
			id: skill.id,
			targetLevel: skill.targetLevel,
			examWeight: skill.examWeight
		})
		.from(skill)
		.where(and(eq(skill.courseId, courseId), ne(skill.status, 'retired')))
		.orderBy(asc(skill.id));
	const checkable = await db
		.selectDistinct({ skillId: itemSkill.skillId })
		.from(itemSkill)
		.innerJoin(item, eq(item.id, itemSkill.itemId))
		.where(
			and(
				eq(item.courseId, courseId),
				eq(itemSkill.role, 'primary'),
				ne(item.status, 'draft'),
				sql`${item.checkerSpec} ->> 'primitive' is not null`,
				sql`${item.checkerSpec} ->> 'primitive' <> 'rubric'`
			)
		);
	const deterministic = new Set(checkable.map((row) => row.skillId));
	return {
		skills: skills.map((row) => ({
			id: row.id,
			targetLevel: row.targetLevel,
			examWeight: row.examWeight,
			selfAssessed: !deterministic.has(row.id)
		})),
		edges: settings.edges ?? [],
		examDate: settings.examDate ?? null,
		targetRetention: settings.targetRetention ?? null
	};
}

export interface LogFilter {
	userId: string;
	courseId: string;
	skillId?: string;
	attemptId?: string;
	/** Pending attempts are not part of the log; the resolving transaction needs its own one. */
	includePending?: boolean;
}

/**
 * The attempt log of a learner in a course in the form status derivation reads it: each attempt
 * with the facts of its item, the primary skill and the learner's calendar day. Attempts whose
 * item has no primary skill, and validation probes of the diagnosis, are not part of any skill's
 * log.
 */
export async function loadSkillLog(db: Executor, filter: LogFilter): Promise<LogAttempt[]> {
	const conditions = [eq(attempt.userId, filter.userId), eq(attempt.courseId, filter.courseId)];
	if (filter.skillId) conditions.push(eq(itemSkill.skillId, filter.skillId));
	if (filter.attemptId) conditions.push(eq(attempt.id, filter.attemptId));
	if (!filter.includePending) conditions.push(ne(attempt.outcome, 'pending'));
	// A validation probe of the diagnosis measures the inferences and must change nothing.
	conditions.push(eq(attempt.validation, false));
	const rows = await db
		.select({
			id: attempt.id,
			itemId: attempt.itemId,
			mode: attempt.mode,
			outcome: attempt.outcome,
			outcomeSource: attempt.outcomeSource,
			confidence: attempt.confidence,
			hintRung: attempt.hintRung,
			revealed: attempt.revealed,
			tutored: attempt.tutored,
			skipped: sql<boolean>`coalesce((${attempt.answer} ->> 'skipped')::boolean, false)`,
			durationMs: attempt.durationMs,
			submittedAt: attempt.submittedAt,
			skillId: itemSkill.skillId,
			expectedSeconds: item.expectedSeconds,
			itemLevel: itemTemplate.targetLevel,
			timeZone: user.timeZone
		})
		.from(attempt)
		.innerJoin(item, eq(item.id, attempt.itemId))
		.innerJoin(itemTemplate, eq(itemTemplate.id, item.templateId))
		.innerJoin(itemSkill, and(eq(itemSkill.itemId, item.id), eq(itemSkill.role, 'primary')))
		.innerJoin(user, eq(user.id, attempt.userId))
		.where(and(...conditions))
		.orderBy(asc(attempt.submittedAt), asc(attempt.id));
	return rows.map((row) => ({
		id: row.id,
		skillId: row.skillId,
		itemId: row.itemId,
		mode: row.mode,
		outcome: row.outcome,
		outcomeSource: row.outcomeSource,
		confidence: row.confidence,
		hintRung: row.hintRung,
		revealed: row.revealed,
		durationMs: row.durationMs,
		submittedAt: row.submittedAt,
		localDay: dayInZone(row.submittedAt, row.timeZone),
		itemLevel: row.itemLevel,
		expectedSeconds: row.expectedSeconds,
		tutored: row.tutored,
		skipped: row.skipped === true
	}));
}

/** Writes the states, inserting or replacing. With `removeOthers` the learner's other rows of the course go. */
export async function saveSkillStates(
	db: Executor,
	input: {
		userId: string;
		courseId: string;
		policyVersion: number;
		states: Iterable<SkillStateRecord>;
		removeOthers?: boolean;
	}
): Promise<void> {
	const records = [...input.states];
	if (records.length > 0) {
		await db
			.insert(skillState)
			.values(
				records.map((record) =>
					fromRecord(input.userId, input.courseId, input.policyVersion, record)
				)
			)
			.onConflictDoUpdate({
				target: [skillState.userId, skillState.skillId],
				set: {
					status: sql`excluded.status`,
					fragile: sql`excluded.fragile`,
					expertise: sql`excluded.expertise`,
					stability: sql`excluded.stability`,
					difficulty: sql`excluded.difficulty`,
					dueAt: sql`excluded.due_at`,
					lastReviewAt: sql`excluded.last_review_at`,
					reps: sql`excluded.reps`,
					lapses: sql`excluded.lapses`,
					counters: sql`excluded.counters`,
					policyVersion: sql`excluded.policy_version`,
					updatedAt: sql`now()`
				}
			});
	}
	if (input.removeOthers) {
		const keep = records.map((record) => record.skillId);
		await db
			.delete(skillState)
			.where(
				and(
					eq(skillState.userId, input.userId),
					eq(skillState.courseId, input.courseId),
					keep.length > 0 ? notInArray(skillState.skillId, keep) : undefined
				)
			);
	}
}

const stored = (card: SkillReview['stateAfter']) => ({ schema_version: 1 as const, ...card });

async function insertReviews(
	db: Executor,
	userId: string,
	reviews: readonly SkillReview[]
): Promise<void> {
	if (reviews.length === 0) return;
	await db
		.insert(reviewLog)
		.values(
			reviews.map((review) => ({
				userId,
				skillId: review.skillId,
				attemptId: review.attemptId,
				grade: review.grade,
				stateBefore: review.stateBefore ? stored(review.stateBefore) : null,
				stateAfter: stored(review.stateAfter),
				elapsedDays: review.elapsedDays,
				scheduledDays: review.scheduledDays,
				algorithm: review.algorithm,
				reviewedAt: new Date(review.reviewedAt)
			}))
		)
		.onConflictDoNothing({ target: reviewLog.attemptId });
}

/** The policy of the course, or the version asked for. Never the newest policy by default. */
async function policyFor(db: Executor, courseId: string, version?: number) {
	const wanted = version ?? (await coursePolicyVersion(db, courseId));
	const row = await getPolicy(db, wanted);
	if (!row) throw new LearningError('policy_missing', 'the policy is missing');
	return { version: row.version, params: row.params as PolicyParams };
}

export interface RebuildResult {
	states: Map<string, SkillStateRecord>;
	reviews: SkillReview[];
	policyVersion: number;
}

/**
 * Rebuilds the derived state of a learner in a course from the attempt log under a policy
 * version (the course's by default): the recompute job for a policy change, an accepted appeal or a
 * change of the exam date. Replaces the rows of `skill_state` and the review log of the course.
 * Reads the attempts and the policy only: nothing of the game layer.
 */
export async function rebuildSkillStates(
	db: Executor,
	input: {
		userId: string;
		courseId: string;
		settings?: CourseSettings;
		policyVersion?: number;
	}
): Promise<RebuildResult> {
	return db.transaction(async (tx) => {
		const policy = await policyFor(tx, input.courseId, input.policyVersion);
		const course = await loadCourseSnapshot(tx, input.courseId, input.settings);
		const log = await loadSkillLog(tx, { userId: input.userId, courseId: input.courseId });
		const result = recomputeCourse(log, course, policy.params);
		await saveSkillStates(tx, {
			userId: input.userId,
			courseId: input.courseId,
			policyVersion: policy.version,
			states: result.states.values(),
			removeOthers: true
		});
		await tx
			.delete(reviewLog)
			.where(
				and(
					eq(reviewLog.userId, input.userId),
					inArray(
						reviewLog.skillId,
						tx.select({ id: skill.id }).from(skill).where(eq(skill.courseId, input.courseId))
					)
				)
			);
		await insertReviews(tx, input.userId, result.reviews);
		return { states: result.states, reviews: result.reviews, policyVersion: policy.version };
	});
}

export interface ConsistencyReport {
	differences: StateDifference[];
	/** Attempts whose review is missing from the log, or that the log holds without a reason. */
	missingReviews: string[];
	extraReviews: string[];
	policyVersion: number;
	/** Rows stored under another policy version than the one checked. */
	otherPolicyRows: number;
}

/**
 * The nightly consistency check: rebuilds in memory and compares with the stored rows and the
 * review log. Reports and never repairs.
 */
export async function checkSkillStates(
	db: Executor,
	input: {
		userId: string;
		courseId: string;
		settings?: CourseSettings;
		policyVersion?: number;
	}
): Promise<ConsistencyReport> {
	const policy = await policyFor(db, input.courseId, input.policyVersion);
	const course = await loadCourseSnapshot(db, input.courseId, input.settings);
	const log = await loadSkillLog(db, { userId: input.userId, courseId: input.courseId });
	const rebuilt = recomputeCourse(log, course, policy.params);
	const rows = await selectSkillStates(db, input.userId, input.courseId);
	const logged = await db
		.select({ attemptId: reviewLog.attemptId })
		.from(reviewLog)
		.innerJoin(skill, eq(skill.id, reviewLog.skillId))
		.where(and(eq(reviewLog.userId, input.userId), eq(skill.courseId, input.courseId)));
	const have = new Set(logged.map((row) => row.attemptId));
	const want = new Set(rebuilt.reviews.map((review) => review.attemptId));
	return {
		differences: diffStates(
			new Map(rows.map((row) => [row.skillId, toRecord(row)])),
			rebuilt.states
		),
		missingReviews: [...want].filter((id) => !have.has(id)).sort(),
		extraReviews: [...have].filter((id) => !want.has(id)).sort(),
		policyVersion: policy.version,
		otherPolicyRows: rows.filter((row) => row.policyVersion !== policy.version).length
	};
}

export interface ResolvedWithState extends ResolvedAttempt {
	/** The state of the attempt's skill after the update; null when the item has no primary skill. */
	state: SkillStateRecord | null;
}

/**
 * Resolves an attempt and updates `skill_state` and the review log in the same transaction. The
 * FSRS grade is written with the outcome. The update is incremental where the attempt is the
 * newest of its skill and a rebuild of the course otherwise: after a correction (an accepted
 * appeal), when the attempt resolved after a later one, and when rows stand under another policy
 * version. Either way the result equals a rebuild from the log.
 */
export async function resolveAttemptAndUpdateState(
	db: Executor,
	attemptId: string,
	options: { settings?: CourseSettings; correction?: boolean } = {}
): Promise<ResolvedWithState> {
	return db.transaction(async (tx) => {
		const current = await findAttempt(tx, attemptId);
		if (!current) throw new LearningError('not_found', 'attempt not found');
		const policy = await policyFor(tx, current.courseId);
		const course = await loadCourseSnapshot(tx, current.courseId, options.settings);
		const [own] = await loadSkillLog(tx, {
			userId: current.userId,
			courseId: current.courseId,
			attemptId,
			includePending: true
		});

		// The fold the grade is computed from: the skill's log without this attempt.
		let before: SkillFold | undefined;
		let selfAssessed = false;
		if (own) {
			selfAssessed = course.skills.find((s) => s.id === own.skillId)?.selfAssessed ?? false;
			const earlier = (
				await loadSkillLog(tx, {
					userId: current.userId,
					courseId: current.courseId,
					skillId: own.skillId
				})
			).filter((entry) => entry.id !== attemptId);
			before = deriveSkill(earlier, policy.params, {
				examDate: course.examDate,
				targetRetention: course.targetRetention,
				selfAssessed,
				targetLevel: course.skills.find((s) => s.id === own.skillId)?.targetLevel ?? 'apply'
			}).fold;
		}

		const resolved = await resolveAttempt(tx, attemptId, {
			...(options.correction === undefined ? {} : { correction: options.correction }),
			grade: (resolution) =>
				own && before
					? gradeOf(
							before,
							{ ...own, outcome: resolution.outcome, outcomeSource: resolution.source },
							policy.params,
							{ selfAssessed }
						)
					: null
		});
		if (!own) return { ...resolved, state: null };

		const rows = await selectSkillStates(tx, current.userId, current.courseId);
		const stale = rows.some((row) => row.policyVersion !== policy.version);
		if (stale || options.correction) {
			const rebuilt = await rebuildSkillStates(tx, {
				userId: current.userId,
				courseId: current.courseId,
				...(options.settings === undefined ? {} : { settings: options.settings }),
				policyVersion: policy.version
			});
			return { ...resolved, state: rebuilt.states.get(own.skillId) ?? null };
		}

		const [now] = await loadSkillLog(tx, {
			userId: current.userId,
			courseId: current.courseId,
			attemptId
		});
		if (!now) return { ...resolved, state: null };
		const folds = foldsOf(rows.map(toRecord));
		const fold = folds.get(now.skillId);
		const skillLog =
			fold && isInOrder(fold, now)
				? []
				: await loadSkillLog(tx, {
						userId: current.userId,
						courseId: current.courseId,
						skillId: now.skillId
					});
		// A skill with a log but no row (rows lost, never written) is rebuilt with the course.
		if (!fold && skillLog.length > 1) {
			const rebuilt = await rebuildSkillStates(tx, {
				userId: current.userId,
				courseId: current.courseId,
				...(options.settings === undefined ? {} : { settings: options.settings }),
				policyVersion: policy.version
			});
			return { ...resolved, state: rebuilt.states.get(now.skillId) ?? null };
		}
		const applied = applyAttempt({
			folds,
			attempt: now,
			course,
			policy: policy.params,
			skillLog: () => skillLog
		});
		const before2 = new Map(rows.map((row) => [row.skillId, toRecord(row)]));
		const changed = [...applied.states.values()].filter((record) => {
			const old = before2.get(record.skillId);
			return !old || !sameState(old, record);
		});
		await saveSkillStates(tx, {
			userId: current.userId,
			courseId: current.courseId,
			policyVersion: policy.version,
			states: changed
		});
		const gone = rows.filter((row) => !applied.states.has(row.skillId)).map((row) => row.skillId);
		if (gone.length > 0) {
			await tx
				.delete(skillState)
				.where(and(eq(skillState.userId, current.userId), inArray(skillState.skillId, gone)));
		}
		if (applied.rebuilt) {
			await tx
				.delete(reviewLog)
				.where(and(eq(reviewLog.userId, current.userId), eq(reviewLog.skillId, now.skillId)));
			await insertReviews(tx, current.userId, applied.rebuilt);
		} else if (applied.review) {
			await insertReviews(tx, current.userId, [applied.review]);
		}
		return { ...resolved, state: applied.states.get(now.skillId) ?? null };
	});
}

export interface RecomputeJobInput {
	courseId: string;
	/** One learner, or every learner with attempts in the course. */
	userId?: string;
	/** `rebuild` writes; `check` reports differences and writes nothing. */
	mode: 'rebuild' | 'check';
	/** The policy version to derive under; the course's by default. */
	policyVersion?: number;
	/** The enrolment settings of a learner (exam date, retention) and the graph. */
	settingsFor?: (userId: string) => Promise<CourseSettings> | CourseSettings;
	/** Called after the skill states of a learner were rebuilt (mode `rebuild` only): the game tables. */
	afterRebuild?: (userId: string) => Promise<void>;
}

export interface RecomputeJobResult {
	users: number;
	rebuilt: number;
	/** Learners whose stored state differs from the log (mode `check`). */
	inconsistent: { userId: string; report: ConsistencyReport }[];
}

/**
 * The recompute job of docs/05: after a policy change, after an accepted appeal, and as the
 * nightly consistency check, which reports and does not repair. The worker wires this function to
 * a queue; it holds the whole logic.
 */
export async function runRecomputeJob(
	db: Db,
	input: RecomputeJobInput
): Promise<RecomputeJobResult> {
	const users = input.userId
		? [input.userId]
		: (
				await db
					.selectDistinct({ userId: attempt.userId })
					.from(attempt)
					.where(eq(attempt.courseId, input.courseId))
					.orderBy(asc(attempt.userId))
			).map((row) => row.userId);
	const result: RecomputeJobResult = { users: users.length, rebuilt: 0, inconsistent: [] };
	for (const userId of users) {
		const settings = input.settingsFor ? await input.settingsFor(userId) : undefined;
		const common = {
			userId,
			courseId: input.courseId,
			...(settings === undefined ? {} : { settings }),
			...(input.policyVersion === undefined ? {} : { policyVersion: input.policyVersion })
		};
		if (input.mode === 'rebuild') {
			await rebuildSkillStates(db, common);
			if (input.afterRebuild) await input.afterRebuild(userId);
			result.rebuilt += 1;
		} else {
			const report = await checkSkillStates(db, common);
			if (
				report.differences.length > 0 ||
				report.missingReviews.length > 0 ||
				report.extraReviews.length > 0 ||
				report.otherPolicyRows > 0
			) {
				result.inconsistent.push({ userId, report });
			}
		}
	}
	return result;
}
