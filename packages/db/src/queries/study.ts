import {
	MAX_HINT_RUNG,
	type CourseSnapshot,
	type PolicyParams,
	type SkillStateRecord
} from '@teach/core';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import {
	attempt,
	course,
	enrollment,
	item,
	itemSkill,
	itemTemplate,
	skill,
	studySession,
	xpEvent
} from '../schema';
import { lastExposureTimes } from './item-exposure';
import { getPolicy } from './policy';
import { listSkillStates, loadCourseSnapshot } from './skill-state';

/**
 * Queries of the study routes: the hint rung of a session, practice history, what the composer
 * needs of a learner's course. The rung and the order of a practice session live in
 * `study_session.plan`, which only these functions write after the session was created.
 */

/**
 * Climbs one rung of the hint ladder for an item of an open session, in one statement, so that
 * two requests at once climb two rungs and never skip or repeat one. Returns the rung now
 * reached; undefined when the session has ended or does not exist.
 */
export async function climbHint(
	db: Executor,
	sessionId: string,
	itemId: string
): Promise<number | undefined> {
	const result = await db.execute<{ rung: number }>(sql`
		update study_session
		set plan = jsonb_set(
			plan,
			'{hints}',
			coalesce(plan -> 'hints', '{}'::jsonb) || jsonb_build_object(
				${itemId}::text,
				least(coalesce((plan -> 'hints' ->> ${itemId}::text)::int, 0) + 1, ${MAX_HINT_RUNG}::int)
			),
			true
		)
		where id = ${sessionId} and ended_at is null
		returning (plan -> 'hints' ->> ${itemId}::text)::int as rung
	`);
	return result.rows[0]?.rung;
}

/**
 * Notes in the plan of an open session that the tutor was asked about an item before its answer
 * was sent (`plan.tutored`), once; the attempt is then written with `tutored = true`.
 */
export async function markTutored(db: Executor, sessionId: string, itemId: string): Promise<void> {
	await db.execute(sql`
		update study_session
		set plan = jsonb_set(
			plan,
			'{tutored}',
			coalesce(plan -> 'tutored', '[]'::jsonb) || to_jsonb(${itemId}::text),
			true
		)
		where id = ${sessionId}
			and ended_at is null
			and not coalesce(plan -> 'tutored', '[]'::jsonb) ? ${itemId}::text
	`);
}

/**
 * Records the principle a learner chose for one step of a worked example in an introduction
 * (`plan.explained[itemId][step]`), in one statement, so that two answers on different steps at
 * once both stay: the row lock makes the second update read the plan the first one wrote. The first
 * choice of a step is kept. Returns the choice that stands, or null when the session is not open.
 */
export async function recordExplanation(
	db: Executor,
	sessionId: string,
	itemId: string,
	step: number,
	principle: string
): Promise<string | null> {
	const key = String(step);
	await db.execute(sql`
		update study_session
		set plan = jsonb_set(
			plan,
			'{explained}',
			coalesce(plan -> 'explained', '{}'::jsonb) || jsonb_build_object(
				${itemId}::text,
				coalesce(plan -> 'explained' -> ${itemId}::text, '{}'::jsonb)
					|| jsonb_build_object(${key}::text, to_jsonb(${principle}::text))
			),
			true
		)
		where id = ${sessionId}
			and ended_at is null
			and plan -> 'explained' -> ${itemId}::text -> ${key}::text is null
	`);
	const result = await db.execute<{ chosen: string | null }>(sql`
		select plan -> 'explained' -> ${itemId}::text ->> ${key}::text as chosen
		from study_session
		where id = ${sessionId}
	`);
	return result.rows[0]?.chosen ?? null;
}

/**
 * Moves the cursor of an introduction's plan from `from` to `to`, touching no other key of the
 * plan (a self-explanation written at the same moment stays). Of two moves at once from the same
 * step only one applies. Returns whether this call moved it.
 */
export async function moveSessionCursor(
	db: Executor,
	sessionId: string,
	from: number,
	to: number
): Promise<boolean> {
	const result = await db.execute<{ id: string }>(sql`
		update study_session
		set plan = jsonb_set(plan, '{cursor}', to_jsonb(${to}::int), true)
		where id = ${sessionId}
			and (plan ->> 'cursor')::int = ${from}::int
		returning id
	`);
	return result.rows.length === 1;
}

/**
 * Adds the next item to the plan of a session, when the plan still has `expectedLength` items:
 * of two requests at once only one adds. Returns whether this call added it.
 */
export async function appendPlanItem(
	db: Executor,
	sessionId: string,
	itemId: string,
	expectedLength: number
): Promise<boolean> {
	const result = await db.execute<{ id: string }>(sql`
		update study_session
		set plan = jsonb_set(plan, '{itemIds}', coalesce(plan -> 'itemIds', '[]'::jsonb) || to_jsonb(${itemId}::text))
		where id = ${sessionId}
			and ended_at is null
			and jsonb_array_length(coalesce(plan -> 'itemIds', '[]'::jsonb)) = ${expectedLength}::int
		returning id
	`);
	return result.rows.length === 1;
}

/** Replaces the plan of a session that has not ended; the composed session hands its rest on this way. */
export async function replacePlan(
	db: Executor,
	sessionId: string,
	plan: { schema_version: number; [key: string]: unknown }
): Promise<void> {
	await db
		.update(studySession)
		.set({ plan })
		.where(and(eq(studySession.id, sessionId), sql`${studySession.endedAt} is null`));
}

export interface PracticeCandidateRow {
	itemId: string;
	templateId: string;
	expectedSeconds: number;
	answerType: string;
	purpose: 'practice' | 'check';
	/** The kind the item states of itself (`params.kind`), when it states one. */
	declaredKind: string | null;
	skillKind: string;
}

/**
 * The tasks practice may draw for a skill: the active items whose primary skill it is, of a
 * practice or a check template. Never a probe or a worked example (they have their own steps),
 * a held-out item (it measures readiness) or an old exam task. Practice items come first.
 */
export async function listSkillPracticeItems(
	db: Executor,
	courseId: string,
	skillId: string
): Promise<PracticeCandidateRow[]> {
	const rows = await db
		.select({
			itemId: item.id,
			templateId: item.templateId,
			expectedSeconds: item.expectedSeconds,
			answerType: item.answerType,
			purpose: itemTemplate.purpose,
			declaredKind: sql<string | null>`${item.params} ->> 'kind'`,
			skillKind: skill.kind
		})
		.from(item)
		.innerJoin(itemTemplate, eq(itemTemplate.id, item.templateId))
		.innerJoin(itemSkill, eq(itemSkill.itemId, item.id))
		.innerJoin(skill, eq(skill.id, itemSkill.skillId))
		.where(
			and(
				eq(item.courseId, courseId),
				eq(item.status, 'active'),
				// A proof is answered on its own screen, not in the task player.
				ne(item.answerType, 'proof'),
				inArray(itemTemplate.purpose, ['practice', 'check']),
				eq(item.heldout, false),
				ne(item.source, 'exam'),
				eq(itemSkill.skillId, skillId),
				eq(itemSkill.role, 'primary')
			)
		)
		.orderBy(
			sql`case when ${itemTemplate.purpose} = 'practice' then 0 else 1 end`,
			asc(item.createdAt),
			asc(item.id)
		);
	return rows.map((row) => ({ ...row, purpose: row.purpose as 'practice' | 'check' }));
}

export interface ItemAnswerRow {
	itemId: string;
	templateId: string;
	answers: number;
	successes: number;
}

/**
 * How every item of a skill has gone for all learners: decided practice and check answers, and
 * how many went well. A practice answer goes well when it is correct with at most the first
 * hint, no revealed solution and no tutor before the answer; a check answer when it is correct.
 * Aggregates only, for choosing the difficulty of practice.
 */
export async function listSkillItemAnswers(
	db: Executor,
	courseId: string,
	skillId: string
): Promise<ItemAnswerRow[]> {
	const rows = await db
		.select({
			itemId: item.id,
			templateId: item.templateId,
			answers: sql<number>`count(${attempt.id})::int`,
			successes: sql<number>`count(${attempt.id}) filter (where ${attempt.outcome} = 'correct' and (${attempt.mode} = 'check' or (${attempt.hintRung} <= 1 and not ${attempt.revealed} and not ${attempt.tutored})))::int`
		})
		.from(item)
		.innerJoin(itemSkill, and(eq(itemSkill.itemId, item.id), eq(itemSkill.role, 'primary')))
		.leftJoin(
			attempt,
			and(
				eq(attempt.itemId, item.id),
				inArray(attempt.mode, ['practice', 'check']),
				inArray(attempt.outcome, ['correct', 'incorrect', 'partial'])
			)
		)
		.where(and(eq(item.courseId, courseId), eq(itemSkill.skillId, skillId)))
		.groupBy(item.id, item.templateId);
	return rows;
}

export interface PracticeHistory {
	/** Items of the skill the learner has attempted in any mode. */
	seen: Set<string>;
	/** Practice attempts on the skill, oldest first, with what decides whether they went well. */
	recent: {
		itemId: string;
		templateId: string;
		outcome: string;
		hintRung: number;
		revealed: boolean;
		tutored: boolean;
		answerType: string;
		declaredKind: string | null;
		skillKind: string;
	}[];
}

/** What the next practice task of a skill is chosen from: variants seen, and how it has been going. */
export async function loadPracticeHistory(
	db: Executor,
	userId: string,
	courseId: string,
	skillId: string
): Promise<PracticeHistory> {
	const rows = await db
		.select({
			itemId: attempt.itemId,
			templateId: item.templateId,
			mode: attempt.mode,
			outcome: attempt.outcome,
			hintRung: attempt.hintRung,
			revealed: attempt.revealed,
			tutored: attempt.tutored,
			answerType: item.answerType,
			declaredKind: sql<string | null>`${item.params} ->> 'kind'`,
			skillKind: skill.kind
		})
		.from(attempt)
		.innerJoin(item, eq(item.id, attempt.itemId))
		.innerJoin(itemSkill, and(eq(itemSkill.itemId, item.id), eq(itemSkill.role, 'primary')))
		.innerJoin(skill, eq(skill.id, itemSkill.skillId))
		.where(
			and(
				eq(attempt.userId, userId),
				eq(attempt.courseId, courseId),
				eq(itemSkill.skillId, skillId)
			)
		)
		.orderBy(asc(attempt.submittedAt), asc(attempt.id));
	return {
		seen: new Set(rows.map((row) => row.itemId)),
		recent: rows
			.filter((row) => row.mode === 'practice')
			.map((row) => ({
				itemId: row.itemId,
				templateId: row.templateId,
				outcome: row.outcome,
				hintRung: row.hintRung,
				revealed: row.revealed,
				tutored: row.tutored,
				answerType: row.answerType,
				declaredKind: row.declaredKind,
				skillKind: row.skillKind
			}))
	};
}

export interface ActiveItemRow {
	itemId: string;
	skillId: string;
	answerType: string;
	expectedSeconds: number;
}

/** Every active item of the course with its primary skill: what a session can be filled from. */
export async function listActiveItemsWithSkill(
	db: Executor,
	courseId: string
): Promise<ActiveItemRow[]> {
	return db
		.select({
			itemId: item.id,
			skillId: itemSkill.skillId,
			answerType: item.answerType,
			expectedSeconds: item.expectedSeconds
		})
		.from(item)
		.innerJoin(itemSkill, and(eq(itemSkill.itemId, item.id), eq(itemSkill.role, 'primary')))
		.where(
			and(eq(item.courseId, courseId), eq(item.status, 'active'), ne(item.answerType, 'proof'))
		)
		.orderBy(asc(item.createdAt), asc(item.id));
}

/**
 * The active proofs of the course that may serve as checks (a `check` template, not held out), with
 * their primary skill: answered on the screen of the proof, never in a session.
 */
export async function listActiveProofItems(
	db: Executor,
	courseId: string
): Promise<{ itemId: string; skillId: string }[]> {
	return db
		.select({ itemId: item.id, skillId: itemSkill.skillId })
		.from(item)
		.innerJoin(itemSkill, and(eq(itemSkill.itemId, item.id), eq(itemSkill.role, 'primary')))
		.innerJoin(itemTemplate, eq(itemTemplate.id, item.templateId))
		.where(
			and(
				eq(item.courseId, courseId),
				eq(item.status, 'active'),
				eq(item.answerType, 'proof'),
				eq(itemTemplate.purpose, 'check'),
				eq(item.heldout, false)
			)
		)
		.orderBy(asc(item.createdAt), asc(item.id));
}

/**
 * When the learner last saw each item, in milliseconds: the last attempt, or the last time it was
 * read as a worked example in an introduction (`item_exposure`), whichever is later. Variant
 * selection treats a read example like an answered task.
 */
export async function lastAttemptTimes(
	db: Executor,
	userId: string,
	courseId: string
): Promise<Map<string, number>> {
	const rows = await db
		.select({ itemId: attempt.itemId, at: sql<Date>`max(${attempt.submittedAt})` })
		.from(attempt)
		.where(and(eq(attempt.userId, userId), eq(attempt.courseId, courseId)))
		.groupBy(attempt.itemId);
	const seen = await lastExposureTimes(db, userId, courseId);
	for (const row of rows) {
		const at = new Date(row.at).getTime();
		seen.set(row.itemId, Math.max(at, seen.get(row.itemId) ?? at));
	}
	return seen;
}

export interface StudySettings {
	examDate: string | null;
	targetRetention: number;
	dailyMinutes: number;
}

/** The enrolment settings the composer reads; the defaults of the table when there is no row. */
export async function loadStudySettings(
	db: Executor,
	userId: string,
	courseId: string
): Promise<StudySettings> {
	const [row] = await db
		.select({
			examDate: enrollment.examDate,
			targetRetention: enrollment.targetRetention,
			dailyMinutes: enrollment.dailyMinutes
		})
		.from(enrollment)
		.where(and(eq(enrollment.userId, userId), eq(enrollment.courseId, courseId)))
		.limit(1);
	return row ?? { examDate: null, targetRetention: 0.9, dailyMinutes: 20 };
}

export interface PassageRow {
	id: string;
	documentId: string;
	filename: string;
	pageFrom: number;
	pageTo: number;
	contentMd: string;
}

/**
 * The passages of the course material that the given skills were drawn from (`skill.origin`
 * names their chunks), for an explanation to cite. Empty when the skills carry no origin.
 */
export async function listSkillPassages(
	db: Executor,
	courseId: string,
	skillIds: readonly string[],
	limit = 8
): Promise<PassageRow[]> {
	if (skillIds.length === 0) return [];
	const origins = await db
		.select({ origin: skill.origin })
		.from(skill)
		.where(and(eq(skill.courseId, courseId), inArray(skill.id, [...skillIds])));
	const chunkIds = [
		...new Set(
			origins.flatMap((row) =>
				Array.isArray(row.origin.chunk_ids)
					? row.origin.chunk_ids.filter((id): id is string => typeof id === 'string')
					: []
			)
		)
	].slice(0, limit);
	if (chunkIds.length === 0) return [];
	const rows = await db.execute<{
		id: string;
		document_id: string;
		filename: string;
		page_from: number;
		page_to: number;
		content_md: string;
	}>(sql`
		select c.id, c.document_id, d.filename, c.page_from, c.page_to, c.content_md
		from source_chunk c join source_document d on d.id = c.document_id
		where c.course_id = ${courseId} and c.id in (${sql.join(
			chunkIds.map((id) => sql`${id}::uuid`),
			sql`, `
		)})
		order by c.document_id, c.ordinal
	`);
	return rows.rows.map((row) => ({
		id: row.id,
		documentId: row.document_id,
		filename: row.filename,
		pageFrom: row.page_from,
		pageTo: row.page_to,
		contentMd: row.content_md
	}));
}

/** One passage of a course, or undefined; also when the ingestion tables do not exist yet. */
export async function findPassage(
	db: Executor,
	courseId: string,
	passageId: string
): Promise<PassageRow | undefined> {
	const rows = await db.execute<{
		id: string;
		document_id: string;
		filename: string;
		page_from: number;
		page_to: number;
		content_md: string;
	}>(sql`
		select c.id, c.document_id, d.filename, c.page_from, c.page_to, c.content_md
		from source_chunk c join source_document d on d.id = c.document_id
		where c.course_id = ${courseId} and c.id = ${passageId}::uuid
		limit 1
	`);
	const row = rows.rows[0];
	return (
		row && {
			id: row.id,
			documentId: row.document_id,
			filename: row.filename,
			pageFrom: row.page_from,
			pageTo: row.page_to,
			contentMd: row.content_md
		}
	);
}

/** The newest session of a learner in a course that has not ended, in any of the given modes. */
export async function findOpenSession(
	db: Executor,
	userId: string,
	courseId: string
): Promise<typeof studySession.$inferSelect | undefined> {
	const [row] = await db
		.select()
		.from(studySession)
		.where(
			and(
				eq(studySession.userId, userId),
				eq(studySession.courseId, courseId),
				sql`${studySession.endedAt} is null`
			)
		)
		.orderBy(desc(studySession.startedAt), desc(studySession.id))
		.limit(1);
	return row;
}

export interface ComposerState {
	course: CourseSnapshot;
	states: Map<string, SkillStateRecord>;
	policy: PolicyParams;
	policyVersion: number;
}

/**
 * What `composeSession` reads of a learner's course: the skills with the graph, the stored state
 * of each skill, and the policy the course is under. The graph comes from the caller.
 */
export async function loadComposerState(
	db: Executor,
	userId: string,
	courseId: string,
	settings: {
		edges: readonly { from: string; to: string }[];
		examDate: string | null;
		targetRetention: number;
	}
): Promise<ComposerState> {
	const [row] = await db
		.select({ policyVersion: course.policyVersion })
		.from(course)
		.where(eq(course.id, courseId))
		.limit(1);
	const policy = row ? await getPolicy(db, row.policyVersion) : undefined;
	if (!row || !policy) throw new Error('the policy of the course is missing');
	const snapshot = await loadCourseSnapshot(db, courseId, settings);
	const states = await listSkillStates(db, userId, courseId);
	return {
		course: snapshot,
		policy: policy.params as PolicyParams,
		policyVersion: row.policyVersion,
		states: new Map(
			states.map((state) => [
				state.skillId,
				{
					skillId: state.skillId,
					status: state.status,
					fragile: state.fragile,
					expertise: state.expertise,
					stability: state.stability,
					difficulty: state.difficulty,
					dueAt: state.dueAt ? state.dueAt.getTime() : null,
					lastReviewAt: state.lastReviewAt ? state.lastReviewAt.getTime() : null,
					reps: state.reps,
					lapses: state.lapses,
					counters: state.counters
				}
			])
		)
	};
}

/** The XP of one attempt, as the game layer has counted it; 0 before it is counted. */
export async function attemptXp(db: Executor, attemptId: string): Promise<number> {
	const [row] = await db
		.select({ total: sql<number>`coalesce(sum(${xpEvent.xp}), 0)::int` })
		.from(xpEvent)
		.where(eq(xpEvent.attemptId, attemptId));
	return row?.total ?? 0;
}

/** The XP the attempts of one session have earned so far. */
export async function sessionXp(db: Executor, sessionId: string): Promise<number> {
	const [row] = await db
		.select({ total: sql<number>`coalesce(sum(${xpEvent.xp}), 0)::int` })
		.from(xpEvent)
		.innerJoin(attempt, eq(attempt.id, xpEvent.attemptId))
		.where(eq(attempt.studySessionId, sessionId));
	return row?.total ?? 0;
}
