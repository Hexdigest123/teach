import { DEFAULT_VARIANTS, enqueueVariants, evaluatePublication } from '@teach/factory';
import { findItemTemplate, type Db } from '@teach/db';
import type { JobSystem } from '@teach/jobs/queue';
import type { AuthorDeps } from '../author/access.ts';

/** The shape the factory asks of a queue: the outcome of putting a job in it. */
export const enqueueIn =
	(jobs: () => Pick<JobSystem, 'enqueue'>) =>
	async (
		kind: string,
		input: unknown,
		target: { entityId: string; courseId: string; userId: string | null }
	) => {
		const { outcome } = await jobs().enqueue(kind, input, target);
		return { outcome };
	};

/**
 * What follows an approval (docs/06, variant generation and stage 10): the first variants of each
 * approved template are queued, and the course is published when approved templates now cover
 * the threshold of the exam weight. The approval is final before this runs; a failure is logged
 * by its reason and the next approval, or a top-up, does the work again.
 */
export function approvalFollowUp(
	db: Db,
	jobs: () => Pick<JobSystem, 'enqueue'>
): NonNullable<AuthorDeps['afterApprove']> {
	const enqueue = enqueueIn(jobs);
	return async ({ courseId, templateIds, userId }) => {
		try {
			for (const id of templateIds) {
				const row = await findItemTemplate(db, id);
				if (row === undefined || row.status !== 'approved' || row.courseId !== courseId) continue;
				await enqueueVariants({ enqueue, courseId, userId }, row, DEFAULT_VARIANTS);
			}
			await evaluatePublication(db, courseId);
		} catch (cause) {
			console.error(
				JSON.stringify({
					level: 'error',
					event: 'approval_follow_up_failed',
					reason: cause instanceof Error ? cause.name : 'unknown'
				})
			);
		}
	};
}
