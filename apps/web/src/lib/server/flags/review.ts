import { error } from '@sveltejs/kit';
import { flagKinds, flagStatuses, type AppealOutcome } from '@teach/core';
import {
	findFlagDetail,
	FlagError,
	flagSorts,
	queryFlagTable,
	reinstateItem,
	resolveFlag
} from '@teach/db';
import { finishView, readTableState, type TableSpec } from '#lib/table-query.ts';
import { renderMarkdown } from '../markdown.ts';
import { isId, requireAuthor, type AuthorDeps, type AuthorEvent } from '../author/access.ts';
import { audit } from '../author/common.ts';
import { refuse } from '../templates-review/problems.ts';

/** The authoring dependencies and the queue of the rebuild that follows an accepted appeal. */
export interface FlagDeps extends AuthorDeps {
	enqueueRecompute: (input: { courseId: string; userId: string; flagId: string }) => Promise<void>;
}

const flagTable = {
	sorts: flagSorts,
	defaultSort: { column: 'createdAt', direction: 'desc' },
	defaultPageSize: 25,
	searchLength: 80,
	filters: {
		status: (value: string) => flagStatuses.find((status) => status === value),
		kind: (value: string) => flagKinds.find((kind) => kind === value)
	}
} as const satisfies TableSpec<(typeof flagSorts)[number], 'status' | 'kind'>;

/** The flags of a course, open ones first by default. */
export async function loadFlags(deps: FlagDeps, event: AuthorEvent, courseId: string) {
	const { user } = await requireAuthor(deps, event, courseId);
	const state = readTableState(event.url.searchParams, flagTable);
	const status = state.filters.status === '' ? undefined : (state.filters.status as never);
	const kind = state.filters.kind === '' ? undefined : (state.filters.kind as never);
	let page: Awaited<ReturnType<typeof queryFlagTable>> | null = null;
	try {
		page = await queryFlagTable(deps.db, courseId, {
			search: state.q,
			sort: state.sort,
			direction: state.direction,
			page: state.page,
			pageSize: state.pageSize,
			status,
			kind
		});
	} catch (cause) {
		console.error(
			JSON.stringify({
				level: 'error',
				event: 'flag_table_failed',
				reason: cause instanceof Error ? cause.name : 'unknown'
			})
		);
	}
	return {
		courseId,
		timeZone: user.timeZone,
		table: finishView(state, page?.total ?? 0, page?.page ?? 1),
		failed: page === null,
		flags: (page?.items ?? []).map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }))
	};
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** One flag with the learner's note, the attempt, the item and the verdicts, newest last. */
export async function loadFlag(
	deps: FlagDeps,
	event: AuthorEvent,
	courseId: string,
	flagId: string
) {
	const { user, course } = await requireAuthor(deps, event, courseId);
	if (!isId(flagId)) error(404, 'Not found');
	const detail = await findFlagDetail(deps.db, courseId, flagId);
	if (detail === undefined) error(404, 'Not found');
	const language = course.locale === 'en' ? 'en' : 'de';
	const answer = detail.attempt?.answer as { display?: unknown; value?: unknown } | undefined;
	return {
		courseId,
		timeZone: user.timeZone,
		flag: {
			id: detail.flag.id,
			kind: detail.flag.kind,
			status: detail.flag.status,
			note: detail.flag.note,
			createdAt: detail.flag.createdAt.toISOString(),
			resolvedAt: detail.flag.resolvedAt?.toISOString() ?? null,
			resolutionNote: detail.flag.resolutionNote,
			checkerAtFault: detail.flag.checkerAtFault
		},
		learner: detail.learner,
		item: {
			id: detail.item.id,
			templateId: detail.item.templateId,
			status: detail.item.status,
			answerType: detail.item.answerType,
			promptHtml: renderMarkdown(detail.item.promptMd, language),
			referenceHtml: detail.item.referenceSolutionMd
				? renderMarkdown(detail.item.referenceSolutionMd, language)
				: null
		},
		attempt: detail.attempt
			? {
					id: detail.attempt.id,
					outcome: detail.attempt.outcome,
					outcomeSource: detail.attempt.outcomeSource,
					confidence: detail.attempt.confidence,
					submittedAt: detail.attempt.submittedAt.toISOString(),
					skipped: (answer as { skipped?: boolean } | undefined)?.skipped === true,
					shown: Array.isArray(answer?.display)
						? (answer.display as unknown[]).map((entry) =>
								typeof entry === 'string'
									? entry
									: text((entry as { latex?: unknown; text?: unknown } | null)?.latex) ||
										text((entry as { text?: unknown } | null)?.text)
							)
						: typeof answer?.display === 'string'
							? [answer.display]
							: []
				}
			: null,
		verdicts: detail.verdicts.map((verdict) => ({
			id: verdict.id,
			source: verdict.source,
			outcome: verdict.outcome,
			score: verdict.score,
			firstErrorStep: verdict.firstErrorStep,
			engineVersion: verdict.engineVersion,
			reason: text((verdict.detail as { reason?: unknown }).reason) || null,
			createdAt: verdict.createdAt.toISOString()
		})),
		otherFlags: detail.otherFlags
	};
}

const outcomes: readonly AppealOutcome[] = ['correct', 'incorrect'];

/**
 * Accepts or dismisses a flag. Accepting an appeal needs the outcome the editor decided on; the
 * verdicts are corrected and the learner's state rebuilt in one transaction, and the rebuild
 * job is queued as well. Failing to queue it does not undo the correction, which is complete.
 */
export async function resolveFlagAction(
	deps: FlagDeps,
	event: AuthorEvent,
	courseId: string,
	flagId: string,
	decision: 'accept' | 'dismiss'
) {
	const { user } = await requireAuthor(deps, event, courseId);
	if (!isId(flagId)) error(404, 'Not found');
	const form = await event.request.formData();
	const asked = form.get('outcome');
	const outcome = outcomes.find((entry) => entry === asked);
	const note = text(form.get('note')).slice(0, 1000);
	try {
		const done = await resolveFlag(deps.db, {
			courseId,
			flagId,
			editorId: user.id,
			decision,
			...(outcome === undefined ? {} : { outcome }),
			checkerAtFault: form.get('checkerAtFault') === 'on',
			note
		});
		await audit(deps, event, `review.flag.${decision}`, 'item_flag', flagId, {
			kind: done.flag.kind,
			corrected: done.corrected !== null,
			itemSuspended: done.itemSuspended
		});
		if (done.corrected !== null) {
			try {
				await deps.enqueueRecompute({ courseId, userId: done.corrected.userId, flagId });
			} catch (cause) {
				console.error(
					JSON.stringify({
						level: 'error',
						event: 'flag_recompute_enqueue_failed',
						reason: cause instanceof Error ? cause.name : 'unknown'
					})
				);
			}
		}
		return {
			form: 'resolve',
			done: true as const,
			decision,
			corrected: done.corrected !== null,
			itemSuspended: done.itemSuspended
		};
	} catch (cause) {
		if (cause instanceof FlagError) {
			if (cause.code === 'not_found') error(404, 'Not found');
			if (cause.code === 'already_resolved') return refuse('resolve', 'already_resolved');
			if (cause.code === 'outcome_missing') return refuse('resolve', 'outcome_missing');
		}
		throw cause;
	}
}

/** Serves a suspended item again. */
export async function reinstateItemAction(deps: FlagDeps, event: AuthorEvent, courseId: string) {
	await requireAuthor(deps, event, courseId);
	const itemId = text((await event.request.formData()).get('itemId'));
	if (!isId(itemId)) return refuse('reinstate', 'invalid');
	const done = await reinstateItem(deps.db, courseId, itemId);
	if (!done) return refuse('reinstate', 'wrong_status');
	await audit(deps, event, 'review.item.reinstate', 'item', itemId);
	return { form: 'reinstate', done: true as const };
}
