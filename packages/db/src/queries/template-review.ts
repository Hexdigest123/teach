import {
	bulkProblem,
	BULK_MAX,
	drawSample,
	type BulkProblem,
	type Random,
	type TemplateStatus
} from '@teach/core';
import { and, asc, count, desc, eq, ilike, inArray, sql, type SQL } from 'drizzle-orm';
import type { Db, Executor } from '../client';
import { item, itemTemplate, templateBulkReview, type Versioned } from '../schema';
import { containsPattern } from './search';
import { placePage, type TablePage, type TableRequest } from './table';

/**
 * The review queue of templates (REV-2) and the bulk approval with a sample (REV-3). The
 * decisions on one template stay with `reviewTemplate` in the authoring queries; what is here is
 * the list sorted by impact and the batch that has to be sampled before it is approved.
 */

export const reviewSorts = [
	'impact',
	'prompt',
	'status',
	'answerType',
	'skill',
	'updatedAt'
] as const;
export type ReviewSort = (typeof reviewSorts)[number];

export interface ReviewTableFilter extends TableRequest<ReviewSort> {
	status?: TemplateStatus;
}

export interface ReviewRow {
	id: string;
	prompt: string;
	status: TemplateStatus;
	answerType: string;
	skill: string | null;
	/** `passed`, `failed` or `error` of the last run; null when the gates have not run. */
	report: string | null;
	/** Exam weight of the primary skill times one plus the skills that need it. */
	impact: number;
	updatedAt: Date;
}

/** The statuses the review works on: everything that is not approved or retired already, and suspended. */
export const reviewStatuses = ['draft', 'validated', 'rejected', 'suspended'] as const;

const primarySkill = sql`(select ts.skill_id from template_skill ts where ts.template_id = item_template.id and ts.role = 'primary' limit 1)`;
const impactSql = sql<number>`coalesce((select s.exam_weight * (1 + (select count(*) from skill_edge e where e.from_skill_id = s.id and e.type = 'requires' and e.status = 'approved')) from skill s where s.id = ${primarySkill}), 0)`;

export async function queryReviewTemplates(
	db: Executor,
	courseId: string,
	filter: ReviewTableFilter
): Promise<TablePage<ReviewRow>> {
	const search = filter.search?.trim() ?? '';
	const where = and(
		eq(itemTemplate.courseId, courseId),
		sql`${itemTemplate.generatorCode} is not null`,
		filter.status === undefined
			? inArray(itemTemplate.status, [...reviewStatuses])
			: eq(itemTemplate.status, filter.status),
		search === '' ? undefined : ilike(itemTemplate.promptTemplateMd, containsPattern(search))
	);
	const [counted] = await db.select({ total: count() }).from(itemTemplate).where(where);
	const total = counted?.total ?? 0;
	const { page, pageSize, offset } = placePage(filter, total);
	const sort = filter.sort ?? 'impact';
	const order =
		(filter.direction ?? (sort === 'impact' || sort === 'updatedAt' ? 'desc' : 'asc')) === 'asc'
			? asc
			: desc;
	const skillName = sql<string | null>`(select s.name from skill s where s.id = ${primarySkill})`;
	const by: SQL[] = (() => {
		switch (sort) {
			case 'prompt':
				return [order(sql`lower(${itemTemplate.promptTemplateMd})`)];
			case 'status':
				return [order(itemTemplate.status)];
			case 'answerType':
				return [order(itemTemplate.answerType)];
			case 'skill':
				return [order(sql`lower(${skillName})`)];
			case 'updatedAt':
				return [order(itemTemplate.updatedAt)];
			default:
				return [order(impactSql)];
		}
	})();
	const rows = await db
		.select({
			id: itemTemplate.id,
			prompt: sql<string>`left(${itemTemplate.promptTemplateMd}, 160)`,
			status: itemTemplate.status,
			answerType: itemTemplate.answerType,
			skill: skillName,
			report: sql<string | null>`${itemTemplate.validationReport} ->> 'overall'`,
			impact: impactSql.mapWith(Number),
			updatedAt: itemTemplate.updatedAt
		})
		.from(itemTemplate)
		.where(where)
		.orderBy(...by, desc(itemTemplate.id))
		.limit(pageSize)
		.offset(offset);
	return { items: rows, total, page, pageSize };
}

/** Templates per status for the counts of the queue. */
export async function countReviewTemplates(
	db: Executor,
	courseId: string
): Promise<Record<string, number>> {
	const rows = await db
		.select({ status: itemTemplate.status, n: count() })
		.from(itemTemplate)
		.where(and(eq(itemTemplate.courseId, courseId), sql`${itemTemplate.generatorCode} is not null`))
		.groupBy(itemTemplate.status);
	return Object.fromEntries(rows.map((row) => [row.status, row.n]));
}

export interface CleanTemplate {
	id: string;
	fingerprint: string;
	prompt: string;
}

/**
 * Templates that passed every gate with nothing skipped or failed, and that are still waiting
 * for approval, heaviest impact first. At most `BULK_MAX`.
 */
export async function listCleanTemplates(db: Executor, courseId: string): Promise<CleanTemplate[]> {
	return db
		.select({
			id: itemTemplate.id,
			fingerprint: sql<string>`${itemTemplate.validationReport} ->> 'fingerprint'`,
			prompt: sql<string>`left(${itemTemplate.promptTemplateMd}, 160)`
		})
		.from(itemTemplate)
		.where(
			and(
				eq(itemTemplate.courseId, courseId),
				eq(itemTemplate.status, 'validated'),
				sql`${itemTemplate.generatorCode} is not null`,
				sql`${itemTemplate.validationReport} ->> 'overall' = 'passed'`,
				sql`${itemTemplate.validationReport} ->> 'fingerprint' is not null`,
				sql`not exists (select 1 from jsonb_array_elements(${itemTemplate.validationReport} -> 'gates') g where g ->> 'status' <> 'passed')`
			)
		)
		.orderBy(desc(impactSql), asc(itemTemplate.id))
		.limit(BULK_MAX);
}

// Bulk approval

export interface BulkMember {
	id: string;
	fingerprint: string;
}

interface BulkStored extends Versioned {
	schema_version: 1;
	members: BulkMember[];
	sample: string[];
	reviewed: string[];
	rejected: string[];
}

export type BulkErrorCode =
	'not_found' | 'applied' | 'not_in_sample' | 'nothing_to_approve' | BulkProblem;

export class BulkError extends Error {
	constructor(readonly code: BulkErrorCode) {
		super(code);
		this.name = 'BulkError';
	}
}

export interface BulkReview {
	id: string;
	courseId: string;
	userId: string;
	members: BulkMember[];
	sample: string[];
	reviewed: string[];
	rejected: string[];
	appliedAt: Date | null;
	createdAt: Date;
	/** Why the batch cannot be approved yet; null when it can. */
	problem: BulkProblem | null;
}

function toReview(row: typeof templateBulkReview.$inferSelect): BulkReview {
	const state = row.state as unknown as BulkStored;
	return {
		id: row.id,
		courseId: row.courseId,
		userId: row.userId,
		members: state.members,
		sample: state.sample,
		reviewed: state.reviewed,
		rejected: state.rejected,
		appliedAt: row.appliedAt,
		createdAt: row.createdAt,
		problem: bulkProblem({
			members: state.members.map((member) => member.id),
			sample: state.sample,
			reviewed: state.reviewed,
			rejected: state.rejected
		})
	};
}

/**
 * Starts a bulk approval: the clean templates as they are now, and a random sample of them drawn
 * with `random` (the server's own source). Returns undefined when nothing is clean.
 */
export async function startBulkReview(
	db: Db,
	input: { courseId: string; userId: string; random: Random }
): Promise<BulkReview | undefined> {
	const clean = await listCleanTemplates(db, input.courseId);
	if (clean.length === 0) return undefined;
	const state: BulkStored = {
		schema_version: 1,
		members: clean.map(({ id, fingerprint }) => ({ id, fingerprint })),
		sample: drawSample(
			clean.map((template) => template.id),
			input.random
		),
		reviewed: [],
		rejected: []
	};
	const [row] = await db
		.insert(templateBulkReview)
		.values({ courseId: input.courseId, userId: input.userId, state })
		.returning();
	return toReview(row!);
}

export async function findBulkReview(
	db: Executor,
	courseId: string,
	batchId: string
): Promise<BulkReview | undefined> {
	const [row] = await db
		.select()
		.from(templateBulkReview)
		.where(and(eq(templateBulkReview.id, batchId), eq(templateBulkReview.courseId, courseId)))
		.limit(1);
	return row ? toReview(row) : undefined;
}

async function lockBatch(
	tx: Executor,
	input: { courseId: string; userId: string; batchId: string }
) {
	const [row] = await tx
		.select()
		.from(templateBulkReview)
		.where(
			and(
				eq(templateBulkReview.id, input.batchId),
				eq(templateBulkReview.courseId, input.courseId),
				eq(templateBulkReview.userId, input.userId)
			)
		)
		.for('update')
		.limit(1);
	if (!row) throw new BulkError('not_found');
	if (row.appliedAt !== null) throw new BulkError('applied');
	return row;
}

const save = (tx: Executor, id: string, state: BulkStored) =>
	tx.update(templateBulkReview).set({ state }).where(eq(templateBulkReview.id, id));

/** The sampled template has been looked at. Only a template of the sample counts. */
export async function markSampleReviewed(
	db: Db,
	input: { courseId: string; userId: string; batchId: string; templateId: string }
): Promise<BulkReview> {
	return db.transaction(async (tx) => {
		const row = await lockBatch(tx, input);
		const state = row.state as unknown as BulkStored;
		if (!state.sample.includes(input.templateId)) throw new BulkError('not_in_sample');
		if (!state.reviewed.includes(input.templateId)) state.reviewed.push(input.templateId);
		await save(tx, row.id, state);
		return toReview({ ...row, state });
	});
}

/**
 * The person rejects a sampled template: it is rejected, and the batch cannot be approved
 * any more, because the sample showed that the gates let a bad template through.
 */
export async function rejectSampled(
	db: Db,
	input: { courseId: string; userId: string; batchId: string; templateId: string }
): Promise<BulkReview> {
	return db.transaction(async (tx) => {
		const row = await lockBatch(tx, input);
		const state = row.state as unknown as BulkStored;
		if (!state.sample.includes(input.templateId)) throw new BulkError('not_in_sample');
		await tx
			.update(itemTemplate)
			.set({ status: 'rejected' })
			.where(
				and(
					eq(itemTemplate.id, input.templateId),
					eq(itemTemplate.courseId, input.courseId),
					inArray(itemTemplate.status, ['draft', 'validated', 'approved'])
				)
			);
		if (!state.reviewed.includes(input.templateId)) state.reviewed.push(input.templateId);
		if (!state.rejected.includes(input.templateId)) state.rejected.push(input.templateId);
		await save(tx, row.id, state);
		return toReview({ ...row, state });
	});
}

export interface BulkResult {
	approved: number;
	/** Members that changed after the batch was drawn: edited, rerun, rejected or retired. */
	skipped: number;
}

/**
 * Approves the batch. Refused until every template of the sample has been looked at (and
 * refused for good when one of them was rejected). A template that changed since the batch was
 * drawn, shown by its status and the fingerprint of its report, is left alone.
 */
export async function applyBulkReview(
	db: Db,
	input: { courseId: string; userId: string; batchId: string }
): Promise<BulkResult> {
	return db.transaction(async (tx) => {
		const row = await lockBatch(tx, input);
		const review = toReview(row);
		if (review.problem !== null) throw new BulkError(review.problem);
		let approved = 0;
		for (const member of review.members) {
			const rows = await tx
				.update(itemTemplate)
				.set({ status: 'approved' })
				.where(
					and(
						eq(itemTemplate.id, member.id),
						eq(itemTemplate.courseId, input.courseId),
						eq(itemTemplate.status, 'validated'),
						sql`${itemTemplate.validationReport} ->> 'fingerprint' = ${member.fingerprint}`
					)
				)
				.returning({ id: itemTemplate.id });
			approved += rows.length;
		}
		await tx
			.update(templateBulkReview)
			.set({ appliedAt: sql`now()` })
			.where(eq(templateBulkReview.id, row.id));
		return { approved, skipped: review.members.length - approved };
	});
}

// Coverage

export interface CoverageData {
	skills: { id: string; name: string; examWeight: number }[];
	templates: { skillId: string; status: TemplateStatus }[];
	items: {
		skillId: string;
		templateId: string;
		status: 'draft' | 'active' | 'suspended' | 'retired';
		purpose: 'probe' | 'worked_example' | 'practice' | 'check';
		primitive: string | null;
	}[];
	openFlags: number;
}

/** The raw rows of the coverage report: skills of the course that are not retired, their templates and items. */
export async function loadCoverageData(db: Executor, courseId: string): Promise<CoverageData> {
	const skills = (await db.execute(sql`
		select id, name, exam_weight as "examWeight" from skill
		where course_id = ${courseId} and status <> 'retired' order by id
	`)) as unknown as { rows: { id: string; name: string; examWeight: number }[] };
	const templates = (await db.execute(sql`
		select ts.skill_id as "skillId", t.status from item_template t
		join template_skill ts on ts.template_id = t.id and ts.role = 'primary'
		where t.course_id = ${courseId} and t.generator_code is not null
	`)) as unknown as { rows: CoverageData['templates'] };
	const items = (await db.execute(sql`
		select isk.skill_id as "skillId", i.template_id as "templateId", i.status, t.purpose,
			i.checker_spec ->> 'primitive' as primitive
		from item i
		join item_template t on t.id = i.template_id
		join item_skill isk on isk.item_id = i.id and isk.role = 'primary'
		where i.course_id = ${courseId}
	`)) as unknown as { rows: CoverageData['items'] };
	const [flags] = await db
		.execute(
			sql`
		select count(*)::int as n from item_flag where course_id = ${courseId} and status = 'open'
	`
		)
		.then((result) => (result as unknown as { rows: { n: number }[] }).rows);
	return {
		skills: skills.rows.map((row) => ({ ...row, examWeight: Number(row.examWeight) })),
		templates: templates.rows,
		items: items.rows,
		openFlags: flags?.n ?? 0
	};
}

/** Variants of one template, for the detail view: counts per status. */
export async function countTemplateVariants(
	db: Executor,
	templateId: string
): Promise<Record<string, number>> {
	const rows = await db
		.select({ status: item.status, n: count() })
		.from(item)
		.where(eq(item.templateId, templateId))
		.groupBy(item.status);
	return Object.fromEntries(rows.map((row) => [row.status, row.n]));
}
