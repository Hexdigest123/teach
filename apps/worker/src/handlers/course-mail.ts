import {
	courseMailSentSince,
	countFailedIngestJobs,
	countOpenIngestJobs,
	countPagesToCheck,
	findCourse,
	findUserById,
	latestIngestJobAt,
	listSkills,
	type Tx
} from '@teach/db';
import { sql } from 'drizzle-orm';
import type { InputOf, mailCourseProcessed } from '@teach/jobs';
import type { Mailer } from '@teach/mail';
import type { JobHandler } from '../handler';

export interface CourseMailDeps {
	mailer: () => Mailer;
	/** The origin of the web app, for the link in the mail. */
	origin: () => string;
}

/** Thrown while a step of the course is still queued or running; the queue tries again later. */
export class StillProcessing extends Error {
	constructor() {
		super('a step of the course is still queued or running');
		this.name = 'StillProcessing';
	}
}

async function lockMail(tx: Tx, courseId: string): Promise<void> {
	await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`mail:${courseId}`}, 0))`);
}

/**
 * Tells the owner that the pipeline has finished with the course (NTF-1). It waits by
 * retrying until no step is open, then sends once for the whole run: several runs of the same
 * burst (one per document) find that a mail went out after the newest step and send nothing.
 * The mail is sent inside the commit, so a mail that cannot be sent leaves the job to retry.
 */
export function createCourseProcessedHandler(
	deps: CourseMailDeps
): JobHandler<InputOf<typeof mailCourseProcessed>> {
	return async (context) => {
		const { db, run, input } = context;
		const commit = (effect?: Parameters<typeof context.commit>[0]) => context.commit(effect);
		const course = await findCourse(db, input.courseId);
		if (course === undefined) {
			await commit();
			return;
		}
		if ((await countOpenIngestJobs(db, course.id)) > 0) throw new StillProcessing();
		const owner = await findUserById(db, course.ownerId);
		if (owner === undefined) {
			await commit();
			return;
		}
		const since = (await latestIngestJobAt(db, course.id)) ?? new Date(0);
		await commit(async (tx) => {
			// One mail at a time per course, so that two runs cannot both find nothing sent.
			await lockMail(tx, course.id);
			if (await courseMailSentSince(tx, course.id, since, run.id)) return;
			const failed = await countFailedIngestJobs(tx, course.id);
			const skills = (await listSkills(tx, course.id)).filter((s) => s.status !== 'retired');
			const pagesToCheck = await countPagesToCheck(tx, course.id, 'owner');
			const base = deps.origin().replace(/\/$/, '');
			await deps.mailer().send({
				to: owner.email,
				kind: 'course-processed',
				locale: owner.locale,
				data: {
					courseTitle: course.title,
					link: `${base}/courses/${course.id}/${failed > 0 ? 'processing' : 'review'}`,
					skills: skills.length,
					pagesToCheck,
					failed
				}
			});
		});
	};
}
