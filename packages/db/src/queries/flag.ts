import {
	correctionVerdicts,
	FLAG_NOTE_MAX_LENGTH,
	FLAG_RULES_V1,
	suspensionReason,
	templatesToSuspend,
	type AppealOutcome,
	type FlagKind,
	type FlagStatus,
	type PolicyParams,
	type VerdictOutcome,
	type VerdictSource,
	type VersionedJson
} from '@teach/core';
import { and, asc, count, desc, eq, ilike, inArray, ne, sql, type SQL } from 'drizzle-orm';
import type { Db, Executor } from '../client';
import { attempt, enrollment, item, itemFlag, itemTemplate, skillEdge, user } from '../schema';
import { violatedConstraint } from './errors';
import { addVerdict, listVerdicts } from './attempt';
import { getPolicy } from './policy';
import { containsPattern } from './search';
import { resolveAttemptAndUpdateState, type CourseSettings } from './skill-state';
import { placePage, type TablePage, type TableRequest } from './table';

export type ItemFlag = typeof itemFlag.$inferSelect;

export type FlagErrorCode =
	| 'not_found'
	| 'already_resolved'
	| 'attempt_not_yours'
	| 'attempt_pending'
	| 'note_too_long'
	| 'too_many'
	| 'outcome_missing';

/** A refusal of the flag queries for a reason the caller can name. */
export class FlagError extends Error {
	constructor(
		readonly code: FlagErrorCode,
		message: string = code
	) {
		super(message);
		this.name = 'FlagError';
	}
}

/** A learner may leave this many flags in a course per day. */
export const FLAGS_PER_DAY = 40;

export interface NewFlag {
	courseId: string;
	itemId: string;
	userId: string;
	kind: FlagKind;
	note?: string;
	/** The attempt whose verdict is disputed: required for `verdict_appeal`, ignored otherwise. */
	attemptId?: string;
}

export interface CreatedFlag {
	flag: ItemFlag;
	/** False when the learner had flagged the same thing already: nothing new was written. */
	created: boolean;
	/** The rules suspended the item with this flag. */
	itemSuspended: boolean;
	/** The rules suspended the template of the item with this flag. */
	templateSuspended: boolean;
}

/**
 * Stores a learner's flag and applies the suspension rules in the same transaction: two
 * different learners suspend the item, and a template whose variants are flagged far more often
 * than those of the others is suspended with its items. An appeal needs the learner's own
 * resolved attempt on that item. Flagging the same thing twice returns the first flag.
 */
export async function createFlag(db: Db, input: NewFlag): Promise<CreatedFlag> {
	const note = (input.note ?? '').trim();
	if (note.length > FLAG_NOTE_MAX_LENGTH) throw new FlagError('note_too_long');
	return db.transaction(async (tx) => {
		const [own] = await tx
			.select({ id: item.id, templateId: item.templateId })
			.from(item)
			.where(and(eq(item.id, input.itemId), eq(item.courseId, input.courseId)))
			.limit(1);
		if (!own) throw new FlagError('not_found', 'item not found');

		let attemptId: string | null = null;
		if (input.kind === 'verdict_appeal') {
			const [row] = await tx
				.select()
				.from(attempt)
				.where(eq(attempt.id, input.attemptId ?? '00000000-0000-0000-0000-000000000000'))
				.limit(1);
			if (
				!row ||
				row.userId !== input.userId ||
				row.itemId !== input.itemId ||
				row.courseId !== input.courseId
			)
				throw new FlagError('attempt_not_yours');
			if (row.outcome === 'pending') throw new FlagError('attempt_pending');
			attemptId = row.id;
		}

		const since = new Date(Date.now() - 86_400_000);
		const [recent] = await tx
			.select({ n: count() })
			.from(itemFlag)
			.where(
				and(
					eq(itemFlag.userId, input.userId),
					eq(itemFlag.courseId, input.courseId),
					sql`${itemFlag.createdAt} > ${since}`
				)
			);
		if ((recent?.n ?? 0) >= FLAGS_PER_DAY) throw new FlagError('too_many');

		let flag: ItemFlag;
		try {
			// A savepoint: the duplicate is an expected failure that must not poison the transaction.
			flag = await tx.transaction(async (inner) => {
				const [row] = await inner
					.insert(itemFlag)
					.values({
						courseId: input.courseId,
						itemId: input.itemId,
						userId: input.userId,
						kind: input.kind,
						note,
						attemptId
					})
					.returning();
				return row!;
			});
		} catch (cause) {
			const constraint = violatedConstraint(cause);
			if (constraint !== 'item_flag_one_open_idx' && constraint !== 'item_flag_one_appeal_idx')
				throw cause;
			const [existing] = await tx
				.select()
				.from(itemFlag)
				.where(
					attemptId !== null && input.kind === 'verdict_appeal'
						? eq(itemFlag.attemptId, attemptId)
						: and(
								eq(itemFlag.userId, input.userId),
								eq(itemFlag.itemId, input.itemId),
								eq(itemFlag.kind, input.kind),
								eq(itemFlag.status, 'open')
							)
				)
				.limit(1);
			return {
				flag: existing!,
				created: false,
				itemSuspended: false,
				templateSuspended: false
			};
		}

		const itemSuspended = await applyItemRules(tx, input.itemId);
		const templateSuspended = (await applyTemplateRules(tx, input.courseId)).includes(
			own.templateId
		);
		return { flag, created: true, itemSuspended, templateSuspended };
	});
}

/** Suspends the item when its flags say so. Returns whether the item was suspended by this call. */
export async function applyItemRules(db: Executor, itemId: string): Promise<boolean> {
	const flags = await db.select().from(itemFlag).where(eq(itemFlag.itemId, itemId));
	const reason = suspensionReason(
		flags.map((flag) => ({
			userId: flag.userId,
			kind: flag.kind,
			status: flag.status,
			checkerAtFault: flag.checkerAtFault
		})),
		FLAG_RULES_V1
	);
	if (reason === null) return false;
	const rows = await db
		.update(item)
		.set({ status: 'suspended' })
		.where(and(eq(item.id, itemId), eq(item.status, 'active')))
		.returning({ id: item.id });
	return rows.length > 0;
}

/**
 * Suspends the approved templates of a course whose variants are flagged far more often than
 * the others, together with their active items. Returns the templates suspended by this call.
 */
export async function applyTemplateRules(db: Executor, courseId: string): Promise<string[]> {
	const rows = await db
		.select({
			templateId: item.templateId,
			variants: count(),
			flaggedVariants: sql<number>`count(*) filter (where exists (
				select 1 from item_flag f where f.item_id = "item"."id" and f.status <> 'dismissed'
			))`.mapWith(Number),
			learners: sql<number>`(select count(distinct f.user_id) from item_flag f
				join item i2 on i2.id = f.item_id
				where i2.template_id = "item"."template_id" and f.status <> 'dismissed')`.mapWith(Number)
		})
		.from(item)
		.where(and(eq(item.courseId, courseId), inArray(item.status, ['active', 'suspended'])))
		.groupBy(item.templateId);
	const chosen = templatesToSuspend(rows, FLAG_RULES_V1);
	if (chosen.length === 0) return [];
	const suspended = await db
		.update(itemTemplate)
		.set({ status: 'suspended' })
		.where(and(inArray(itemTemplate.id, chosen), eq(itemTemplate.status, 'approved')))
		.returning({ id: itemTemplate.id });
	const ids = suspended.map((row) => row.id);
	if (ids.length > 0) {
		await db
			.update(item)
			.set({ status: 'suspended' })
			.where(and(inArray(item.templateId, ids), eq(item.status, 'active')));
	}
	return ids;
}

/**
 * Takes a suspended template back: it is approved again and its suspended items are served
 * again, except those that still carry a flag that is not dismissed.
 */
export async function reinstateTemplate(db: Db, courseId: string, templateId: string) {
	return db.transaction(async (tx) => {
		const rows = await tx
			.update(itemTemplate)
			.set({ status: 'approved' })
			.where(
				and(
					eq(itemTemplate.id, templateId),
					eq(itemTemplate.courseId, courseId),
					eq(itemTemplate.status, 'suspended')
				)
			)
			.returning({ id: itemTemplate.id });
		if (rows.length === 0) return false;
		await tx
			.update(item)
			.set({ status: 'active' })
			.where(
				and(
					eq(item.templateId, templateId),
					eq(item.status, 'suspended'),
					sql`not exists (select 1 from item_flag f where f.item_id = "item"."id" and f.status <> 'dismissed')`
				)
			);
		return true;
	});
}

/** Serves a suspended item again. */
export async function reinstateItem(db: Executor, courseId: string, itemId: string) {
	const rows = await db
		.update(item)
		.set({ status: 'active' })
		.where(and(eq(item.id, itemId), eq(item.courseId, courseId), eq(item.status, 'suspended')))
		.returning({ id: item.id });
	return rows.length > 0;
}

// The review list

export const flagSorts = ['createdAt', 'kind', 'status', 'item'] as const;
export type FlagSort = (typeof flagSorts)[number];

export interface FlagTableFilter extends TableRequest<FlagSort> {
	status?: FlagStatus;
	kind?: FlagKind;
}

export interface FlagRow {
	id: string;
	kind: FlagKind;
	status: FlagStatus;
	note: string;
	itemId: string;
	itemPrompt: string;
	itemStatus: string;
	hasAttempt: boolean;
	createdAt: Date;
}

export async function queryFlagTable(
	db: Executor,
	courseId: string,
	filter: FlagTableFilter
): Promise<TablePage<FlagRow>> {
	const search = filter.search?.trim() ?? '';
	const where = and(
		eq(itemFlag.courseId, courseId),
		filter.status === undefined ? undefined : eq(itemFlag.status, filter.status),
		filter.kind === undefined ? undefined : eq(itemFlag.kind, filter.kind),
		search === ''
			? undefined
			: sql`(${ilike(itemFlag.note, containsPattern(search))} or ${ilike(item.promptMd, containsPattern(search))})`
	);
	const [counted] = await db
		.select({ total: count() })
		.from(itemFlag)
		.innerJoin(item, eq(item.id, itemFlag.itemId))
		.where(where);
	const total = counted?.total ?? 0;
	const { page, pageSize, offset } = placePage(filter, total);
	const order =
		(filter.direction ??
			(filter.sort === undefined || filter.sort === 'createdAt' ? 'desc' : 'asc')) === 'asc'
			? asc
			: desc;
	const by: SQL[] = (() => {
		switch (filter.sort) {
			case 'kind':
				return [order(itemFlag.kind)];
			case 'status':
				return [order(itemFlag.status)];
			case 'item':
				return [order(sql`lower(${item.promptMd})`)];
			default:
				return [order(itemFlag.createdAt)];
		}
	})();
	const rows = await db
		.select({
			id: itemFlag.id,
			kind: itemFlag.kind,
			status: itemFlag.status,
			note: sql<string>`left(${itemFlag.note}, 160)`,
			itemId: item.id,
			itemPrompt: sql<string>`left(${item.promptMd}, 160)`,
			itemStatus: item.status,
			hasAttempt: sql<boolean>`${itemFlag.attemptId} is not null`,
			createdAt: itemFlag.createdAt
		})
		.from(itemFlag)
		.innerJoin(item, eq(item.id, itemFlag.itemId))
		.where(where)
		.orderBy(...by, desc(itemFlag.id))
		.limit(pageSize)
		.offset(offset);
	return { items: rows, total, page, pageSize };
}

/** Open flags of a course, for the counts of the review workspace. */
export async function countOpenFlags(db: Executor, courseId: string): Promise<number> {
	const [row] = await db
		.select({ n: count() })
		.from(itemFlag)
		.where(and(eq(itemFlag.courseId, courseId), eq(itemFlag.status, 'open')));
	return row?.n ?? 0;
}

export interface FlagDetail {
	flag: ItemFlag;
	learner: string;
	item: {
		id: string;
		templateId: string;
		promptMd: string;
		answerType: string;
		status: string;
		expected: VersionedJson | null;
		referenceSolutionMd: string | null;
	};
	attempt: {
		id: string;
		answer: VersionedJson;
		outcome: string;
		outcomeSource: string | null;
		confidence: number | null;
		submittedAt: Date;
	} | null;
	verdicts: {
		id: string;
		source: VerdictSource;
		outcome: VerdictOutcome;
		score: number | null;
		firstErrorStep: number | null;
		detail: VersionedJson;
		engineVersion: string;
		createdAt: Date;
	}[];
	/** Other flags that are not dismissed on the same item, by other or the same learners. */
	otherFlags: number;
}

export async function findFlagDetail(
	db: Executor,
	courseId: string,
	flagId: string
): Promise<FlagDetail | undefined> {
	const [row] = await db
		.select({ flag: itemFlag, learner: user.name, item })
		.from(itemFlag)
		.innerJoin(user, eq(user.id, itemFlag.userId))
		.innerJoin(item, eq(item.id, itemFlag.itemId))
		.where(and(eq(itemFlag.id, flagId), eq(itemFlag.courseId, courseId)))
		.limit(1);
	if (!row) return undefined;
	const attemptRow =
		row.flag.attemptId === null
			? undefined
			: (await db.select().from(attempt).where(eq(attempt.id, row.flag.attemptId)).limit(1))[0];
	const verdicts = attemptRow ? await listVerdicts(db, attemptRow.id) : [];
	const [others] = await db
		.select({ n: count() })
		.from(itemFlag)
		.where(
			and(
				eq(itemFlag.itemId, row.flag.itemId),
				ne(itemFlag.id, row.flag.id),
				ne(itemFlag.status, 'dismissed')
			)
		);
	return {
		flag: row.flag,
		learner: row.learner,
		item: {
			id: row.item.id,
			templateId: row.item.templateId,
			promptMd: row.item.promptMd,
			answerType: row.item.answerType,
			status: row.item.status,
			expected: row.item.expected,
			referenceSolutionMd: row.item.referenceSolutionMd
		},
		attempt: attemptRow
			? {
					id: attemptRow.id,
					answer: attemptRow.answer,
					outcome: attemptRow.outcome,
					outcomeSource: attemptRow.outcomeSource,
					confidence: attemptRow.confidence,
					submittedAt: attemptRow.submittedAt
				}
			: null,
		verdicts: verdicts.map((verdict) => ({
			id: verdict.id,
			source: verdict.source,
			outcome: verdict.outcome,
			score: verdict.score,
			firstErrorStep: verdict.firstErrorStep,
			detail: verdict.detail,
			engineVersion: verdict.engineVersion,
			createdAt: verdict.createdAt
		})),
		otherFlags: others?.n ?? 0
	};
}

// Resolving

export interface Resolution {
	courseId: string;
	flagId: string;
	editorId: string;
	decision: 'accept' | 'dismiss';
	/** For an appeal: the outcome the attempt gets. */
	outcome?: AppealOutcome;
	/** The item or its checker was wrong: the item is suspended. */
	checkerAtFault?: boolean;
	note?: string;
	/** The enrolment settings of the learner; read from the database when left out. */
	settings?: CourseSettings;
}

export interface Resolved {
	flag: ItemFlag;
	/** The attempt was corrected and the learner's state rebuilt from the log. */
	corrected: { attemptId: string; userId: string; from: string; to: string } | null;
	itemSuspended: boolean;
}

/** The exam date, the target retention and the approved `requires` edges: what a rebuild needs besides the log. */
export async function loadCourseSettings(
	db: Executor,
	courseId: string,
	userId: string
): Promise<CourseSettings> {
	const [enrolled] = await db
		.select({ examDate: enrollment.examDate, targetRetention: enrollment.targetRetention })
		.from(enrollment)
		.where(and(eq(enrollment.courseId, courseId), eq(enrollment.userId, userId)))
		.limit(1);
	const edges = await db
		.select({ from: skillEdge.fromSkillId, to: skillEdge.toSkillId })
		.from(skillEdge)
		.where(
			and(
				eq(skillEdge.courseId, courseId),
				eq(skillEdge.type, 'requires'),
				eq(skillEdge.status, 'approved')
			)
		);
	return {
		edges,
		examDate: enrolled?.examDate ?? null,
		targetRetention: enrolled?.targetRetention ?? null
	};
}

/**
 * Accepts or dismisses a flag. Accepting an appeal adds corrected verdicts to the attempt (the
 * log is only ever appended to), resolves it again as a correction and rebuilds the learner's
 * skill state from the log, all in one transaction. An accepted flag that is not an appeal, or
 * an appeal with `checkerAtFault`, suspends the item. Only an open flag can be resolved, and
 * only once: two editors acting together cannot both win.
 */
export async function resolveFlag(db: Db, input: Resolution): Promise<Resolved> {
	return db.transaction(async (tx) => {
		const [flag] = await tx
			.select()
			.from(itemFlag)
			.where(and(eq(itemFlag.id, input.flagId), eq(itemFlag.courseId, input.courseId)))
			.for('update')
			.limit(1);
		if (!flag) throw new FlagError('not_found');
		if (flag.status !== 'open') throw new FlagError('already_resolved');

		let corrected: Resolved['corrected'] = null;
		const accepted = input.decision === 'accept';
		if (accepted && flag.kind === 'verdict_appeal' && flag.attemptId !== null) {
			if (input.outcome === undefined) throw new FlagError('outcome_missing');
			const [current] = await tx
				.select()
				.from(attempt)
				.where(eq(attempt.id, flag.attemptId))
				.for('update')
				.limit(1);
			if (!current) throw new FlagError('not_found');
			const policyRow = await getPolicy(tx, current.policyVersion);
			if (!policyRow) throw new FlagError('not_found', 'policy missing');
			const verdicts = await listVerdicts(tx, current.id);
			const plan = correctionVerdicts(verdicts, input.outcome, policyRow.params as PolicyParams);
			if (plan.length > 0) {
				for (const verdict of plan) {
					await addVerdict(tx, {
						attemptId: current.id,
						source: verdict.source,
						outcome: verdict.outcome,
						score: verdict.score,
						detail: {
							schema_version: 1,
							reason: 'appeal',
							flag_id: flag.id,
							corrected_by: input.editorId
						},
						engineVersion: 'appeal-1'
					});
				}
				const settings =
					input.settings ?? (await loadCourseSettings(tx, current.courseId, current.userId));
				const resolved = await resolveAttemptAndUpdateState(tx, current.id, {
					settings,
					correction: true
				});
				corrected = {
					attemptId: current.id,
					userId: current.userId,
					from: current.outcome,
					to: resolved.attempt.outcome
				};
			}
		}

		const [updated] = await tx
			.update(itemFlag)
			.set({
				status: accepted ? 'accepted' : 'dismissed',
				checkerAtFault: accepted && input.checkerAtFault === true,
				resolvedBy: input.editorId,
				resolvedAt: sql`now()`,
				resolutionNote: input.note?.trim() ? input.note.trim() : null
			})
			.where(eq(itemFlag.id, flag.id))
			.returning();
		const itemSuspended = accepted ? await applyItemRules(tx, flag.itemId) : false;
		if (accepted) await applyTemplateRules(tx, input.courseId);
		return { flag: updated!, corrected, itemSuspended };
	});
}
