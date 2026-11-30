import { error, redirect } from '@sveltejs/kit';
import {
	renderPrompt,
	reviewStatuses,
	sampleSize,
	type Random,
	type ValidationReport
} from '@teach/core';
import {
	applyBulkReview,
	BulkError,
	countOpenFlags,
	countReviewTemplates,
	countTemplateVariants,
	findBulkReview,
	findItemTemplate,
	listCleanTemplates,
	listTemplateSkills,
	markSampleReviewed,
	queryReviewTemplates,
	rejectSampled,
	reinstateTemplate,
	reviewSorts,
	startBulkReview
} from '@teach/db';
import { finishView, readTableState, type TableSpec } from '#lib/table-query.ts';
import { isId, requireAuthor, type AuthorDeps, type AuthorEvent } from '../author/access.ts';
import { audit } from '../author/common.ts';
import { refuse, type ReviewProblem } from './problems.ts';

/** What the review of templates needs besides the authoring dependencies: the source of the sample. */
export type ReviewDeps = AuthorDeps & { random?: Random };

const defaultRandom: Random = { next: () => Math.random() };

const reviewTable = {
	sorts: reviewSorts,
	defaultSort: { column: 'impact', direction: 'desc' },
	defaultPageSize: 25,
	searchLength: 80,
	filters: {
		status: (value: string) => reviewStatuses.find((status) => status === value)
	}
} as const satisfies TableSpec<(typeof reviewSorts)[number], 'status'>;

/** The queue of templates, heaviest impact first, with the counts and what a bulk approval would take. */
export async function loadReviewTemplates(deps: ReviewDeps, event: AuthorEvent, courseId: string) {
	const { user } = await requireAuthor(deps, event, courseId);
	const state = readTableState(event.url.searchParams, reviewTable);
	const status = state.filters.status === '' ? undefined : (state.filters.status as never);
	let page: Awaited<ReturnType<typeof queryReviewTemplates>> | null = null;
	try {
		page = await queryReviewTemplates(deps.db, courseId, {
			search: state.q,
			sort: state.sort,
			direction: state.direction,
			page: state.page,
			pageSize: state.pageSize,
			status
		});
	} catch (cause) {
		console.error(
			JSON.stringify({
				level: 'error',
				event: 'review_table_failed',
				reason: cause instanceof Error ? cause.name : 'unknown'
			})
		);
	}
	const [counts, clean, openFlags] = await Promise.all([
		countReviewTemplates(deps.db, courseId),
		listCleanTemplates(deps.db, courseId),
		countOpenFlags(deps.db, courseId)
	]);
	return {
		courseId,
		timeZone: user.timeZone,
		table: finishView(state, page?.total ?? 0, page?.page ?? 1),
		failed: page === null,
		templates: (page?.items ?? []).map((row) => ({
			...row,
			updatedAt: row.updatedAt.toISOString()
		})),
		counts,
		clean: { count: clean.length, sample: sampleSize(clean.length) },
		openFlags
	};
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const base = (courseId: string) => `/courses/${courseId}/review/templates`;

/** Draws the batch of clean templates and its sample, and opens it. */
export async function startBulkAction(deps: ReviewDeps, event: AuthorEvent, courseId: string) {
	const { user } = await requireAuthor(deps, event, courseId);
	const batch = await startBulkReview(deps.db, {
		courseId,
		userId: user.id,
		random: deps.random ?? defaultRandom
	});
	if (batch === undefined) return refuse('bulk', 'nothing_clean');
	await audit(deps, event, 'review.bulk.start', 'course', courseId, {
		members: batch.members.length,
		sample: batch.sample.length
	});
	redirect(303, `${base(courseId)}/bulk/${batch.id}`);
}

async function ownBatch(deps: ReviewDeps, event: AuthorEvent, courseId: string, batchId: string) {
	const { user } = await requireAuthor(deps, event, courseId);
	if (!isId(batchId)) error(404, 'Not found');
	const batch = await findBulkReview(deps.db, courseId, batchId);
	// Somebody else's batch looks like none.
	if (batch === undefined || batch.userId !== user.id) error(404, 'Not found');
	return { user, batch };
}

/** The sample of a batch: each template with the variants the gates drew, rendered. */
export async function loadBulk(
	deps: ReviewDeps,
	event: AuthorEvent,
	courseId: string,
	batchId: string
) {
	const { batch } = await ownBatch(deps, event, courseId, batchId);
	const sample = [];
	for (const id of batch.sample) {
		const row = await findItemTemplate(deps.db, id);
		if (row === undefined || row.courseId !== courseId) continue;
		const report = row.validationReport as ValidationReport | null;
		const skills = await listTemplateSkills(deps.db, row.id);
		sample.push({
			id: row.id,
			status: row.status,
			answerType: row.answerType,
			promptTemplate: row.promptTemplateMd,
			overall: report?.overall ?? null,
			skillCount: skills.length,
			looked: batch.reviewed.includes(id),
			rejected: batch.rejected.includes(id),
			variants: (report?.samples ?? []).map((entry) => ({
				seed: entry.seed,
				prompt: renderPrompt(row.promptTemplateMd, entry.params),
				answer: entry.answer
			}))
		});
	}
	return {
		courseId,
		batchId,
		members: batch.members.length,
		applied: batch.appliedAt !== null,
		problem: batch.problem as ReviewProblem | null,
		sample,
		ready: batch.problem === null
	};
}

const bulkRefusal = (cause: unknown, form: string) => {
	if (cause instanceof BulkError) {
		const code = cause.code;
		return refuse(form, code === 'empty' ? 'nothing_clean' : (code as ReviewProblem));
	}
	throw cause;
};

/** The person has looked at one sampled template, or rejects it (which ends the batch). */
export async function sampleAction(
	deps: ReviewDeps,
	event: AuthorEvent,
	courseId: string,
	batchId: string,
	decision: 'looked' | 'reject'
) {
	const { user } = await ownBatch(deps, event, courseId, batchId);
	const form = await event.request.formData();
	const templateId = text(form.get('templateId'));
	if (!isId(templateId)) return refuse('sample', 'invalid');
	const input = { courseId, userId: user.id, batchId, templateId };
	try {
		if (decision === 'looked') await markSampleReviewed(deps.db, input);
		else await rejectSampled(deps.db, input);
	} catch (cause) {
		return bulkRefusal(cause, 'sample');
	}
	if (decision === 'reject')
		await audit(deps, event, 'review.bulk.reject', 'item_template', templateId);
	return { form: 'sample', done: true as const, decision };
}

/** Approves the batch. The server checks that the whole sample was looked at. */
export async function approveBatchAction(
	deps: ReviewDeps,
	event: AuthorEvent,
	courseId: string,
	batchId: string
) {
	const { user } = await ownBatch(deps, event, courseId, batchId);
	try {
		const result = await applyBulkReview(deps.db, { courseId, userId: user.id, batchId });
		await audit(deps, event, 'review.bulk.approve', 'course', courseId, {
			approved: result.approved,
			skipped: result.skipped
		});
		await deps.afterApprove?.({ courseId, templateIds: result.approvedIds, userId: user.id });
		return {
			form: 'approve',
			done: true as const,
			approved: result.approved,
			skipped: result.skipped
		};
	} catch (cause) {
		return bulkRefusal(cause, 'approve');
	}
}

/** The detail of a template: what the authoring page loads, and the counts of its variants. */
export async function loadReviewDetail(
	deps: ReviewDeps,
	event: AuthorEvent,
	courseId: string,
	templateId: string
) {
	await requireAuthor(deps, event, courseId);
	if (!isId(templateId)) error(404, 'Not found');
	const row = await findItemTemplate(deps.db, templateId);
	if (row === undefined || row.courseId !== courseId || row.generatorCode === null)
		error(404, 'Not found');
	return { variantCounts: await countTemplateVariants(deps.db, templateId) };
}

/** A suspended template is served again. Its items that carry an open flag stay out. */
export async function reinstateAction(
	deps: ReviewDeps,
	event: AuthorEvent,
	courseId: string,
	templateId: string
) {
	await requireAuthor(deps, event, courseId);
	if (!isId(templateId)) error(404, 'Not found');
	const done = await reinstateTemplate(deps.db, courseId, templateId);
	if (!done) return refuse('review', 'wrong_status');
	await audit(deps, event, 'review.template.reinstate', 'item_template', templateId);
	return { form: 'review', done: true as const, action: 'reinstate' as const };
}
