import { error, fail } from '@sveltejs/kit';
import {
	budgetStandings,
	countPagesToCheck,
	courseJobRuns,
	courseSpend,
	courseSpendByJobKind,
	listSkills,
	listSourceDocuments
} from '@teach/db';
import { isId, requireSourceManager, type CourseEvent } from '../courses/access.ts';
import type { ReviewDeps } from '../review/deps.ts';
import { isStageKind, type JobLite } from '#lib/review/stages.ts';

/** The reason of a failed step, as far as a person reads it. */
const reasonLength = 300;

/**
 * The processing view: the steps of the pipeline for the course, what they have cost and what
 * the budget leaves. A document is named by its file name, a step by its kind; the input of a
 * step stays on the server.
 */
export async function loadProcessing(deps: ReviewDeps, event: CourseEvent, courseId: string) {
	const { membership, role } = await requireSourceManager(deps.db, event, courseId);
	const course = membership.course;
	const [runs, documents, spend, byKind, standings, skills, toCheck] = await Promise.all([
		courseJobRuns(deps.db, courseId),
		listSourceDocuments(deps.db, courseId),
		courseSpend(deps.db, courseId),
		courseSpendByJobKind(deps.db, courseId),
		budgetStandings(deps.db, { userId: course.ownerId, courseId }, new Date()),
		listSkills(deps.db, courseId),
		countPagesToCheck(deps.db, courseId, role)
	]);
	const names = new Map(documents.map((doc) => [doc.id, doc.filename]));
	const jobs: (JobLite & { name: string | null })[] = runs
		.filter((run) => isStageKind(run.kind))
		.map((run) => ({
			id: run.id,
			kind: run.kind,
			entityId: run.entityId,
			status: run.status,
			attemptCount: run.attemptCount,
			error:
				run.error === null
					? null
					: run.error.length > reasonLength
						? `${run.error.slice(0, reasonLength).trimEnd()}…`
						: run.error,
			name: run.entityType === 'source_document' ? (names.get(run.entityId) ?? null) : null
		}));
	// The budget that is closest to being reached tells most.
	const tightest = [...standings].sort(
		(a, b) => (b.spentMicroUsd / b.limitMicroUsd || 0) - (a.spentMicroUsd / a.limitMicroUsd || 0)
	)[0];
	return {
		course: { id: course.id, title: course.title, status: course.status },
		jobs,
		spend: {
			...spend,
			byKind: Object.fromEntries(byKind.map((row) => [row.kind, row.costMicroUsd]))
		},
		budget: tightest
			? {
					scope: tightest.scope,
					limitMicroUsd: tightest.limitMicroUsd,
					spentMicroUsd: tightest.spentMicroUsd
				}
			: null,
		documents: documents.length,
		skills: skills.filter((skill) => skill.status !== 'retired').length,
		pagesToCheck: toCheck
	};
}

/**
 * Puts a step that gave up back in the queue with the input it had. A step of another course, one
 * that did not fail and one that is not of the ingestion pipeline are not found.
 */
export async function retryJobAction(
	deps: ReviewDeps,
	event: CourseEvent & { request: Request },
	courseId: string
) {
	const { user } = await requireSourceManager(deps.db, event, courseId);
	let data: FormData;
	try {
		data = await event.request.formData();
	} catch {
		return fail(400, { form: 'retry' as const, problem: 'invalid_form' as const });
	}
	const raw = data.get('jobRunId');
	const id = typeof raw === 'string' ? raw : '';
	if (!isId(id)) return fail(400, { form: 'retry' as const, problem: 'invalid_form' as const });
	const run = (await courseJobRuns(deps.db, courseId)).find((row) => row.id === id);
	if (run === undefined || run.status !== 'failed' || !isStageKind(run.kind))
		error(404, 'Not found');
	const input = { ...run.input };
	delete input.schema_version;
	const result = await deps.enqueue(run.kind, input, {
		entityId: run.entityId,
		courseId,
		userId: user.id
	});
	return { form: 'retry' as const, done: true as const, outcome: result.outcome };
}
