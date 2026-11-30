import {
	createCourseWithOwner,
	createSkill,
	insertJobRun,
	markJobRunFailed,
	markJobRunSucceeded,
	schema,
	type Course,
	type JobRun
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import type { MailMessage, Mailer } from '@teach/mail';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCourseProcessedHandler, StillProcessing } from './course-mail';

// The mail of NTF-1 against a real database and a mailer that remembers what it was given: it
// waits for the other steps, is sent once for a burst of runs, says when a step gave up, and goes
// to the owner in the owner's language.

let database: TestDatabase;
let course: Course;
const sent: MailMessage[] = [];
const mailer: Mailer = {
	send: (message) => {
		sent.push(message as MailMessage);
		return Promise.resolve();
	},
	verify: () => Promise.resolve(),
	close: () => {}
};
const handler = createCourseProcessedHandler({
	mailer: () => mailer,
	origin: () => 'https://teach.example.org/'
});
let counter = 0;

async function run(kind: string, queue: string): Promise<JobRun> {
	counter += 1;
	const { run: row } = await insertJobRun(database.db, {
		kind,
		queue,
		courseId: course.id,
		entityType: 'course',
		entityId: `${course.id}:${counter}`,
		inputHash: `h${counter}`,
		input: { schema_version: 1 }
	});
	return row;
}

async function runMail(mailRun: JobRun) {
	await handler({
		run: mailRun,
		input: { courseId: course.id, reason: 'drafted', token: String(counter) },
		attempt: 1,
		db: database.db,
		progress: () => Promise.resolve(),
		commit: async (effect) => {
			await database.db.transaction(async (tx) => {
				await markJobRunSucceeded(tx, mailRun.id);
				await effect?.(tx);
			});
			return true;
		}
	});
}

describe('the course processed mail', () => {
	beforeAll(async () => {
		database = await createTestDatabase();
		const [owner] = await database.db
			.insert(schema.user)
			.values({ name: 'Owner', email: 'owner.mail@example.test', locale: 'en' })
			.returning();
		course = await createCourseWithOwner(database.db, {
			ownerId: owner!.id,
			title: 'Linear algebra',
			locale: 'en'
		});
		await createSkill(database.db, {
			courseId: course.id,
			slug: 'eigenvalues',
			name: 'Eigenvalues'
		});
	});
	afterAll(async () => {
		await database.drop();
	});

	it('waits while a step of the course is still open, and sends nothing yet', async () => {
		await run('ingest.segment', 'ingest');
		const mail = await run('mail.course-processed', 'mail');
		await expect(runMail(mail)).rejects.toBeInstanceOf(StillProcessing);
		expect(sent).toHaveLength(0);
	});

	it('sends one mail to the owner when the steps are done, and not a second for the same burst', async () => {
		await database.pool.query(
			"update job_run set status = 'succeeded', finished_at = now() where queue = 'ingest'"
		);
		const first = await run('mail.course-processed', 'mail');
		const second = await run('mail.course-processed', 'mail');
		await Promise.all([runMail(first), runMail(second)]);
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({
			to: 'owner.mail@example.test',
			kind: 'course-processed',
			locale: 'en',
			data: {
				courseTitle: 'Linear algebra',
				link: `https://teach.example.org/courses/${course.id}/review`,
				skills: 1,
				failed: 0
			}
		});
	});

	it('asks for attention and links to the processing when a step gave up', async () => {
		const broken = await run('ingest.parse', 'ingest');
		await markJobRunFailed(database.db, broken.id, 'boom');
		const mail = await run('mail.course-processed', 'mail');
		await runMail(mail);
		expect(sent).toHaveLength(2);
		expect(sent[1]?.data).toMatchObject({
			failed: 1,
			link: `https://teach.example.org/courses/${course.id}/processing`
		});
	});
});
