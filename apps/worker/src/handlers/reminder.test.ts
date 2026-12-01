import { randomUUID } from 'node:crypto';
import {
	createCourseWithOwner,
	createItem,
	createItemTemplate,
	createSkill,
	disableDailyReminder,
	schema,
	setNotificationSettings
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { createMailer, unsubscribeKey, verifyUnsubscribeToken } from '@teach/mail';
import { waitForMessage } from '@teach/mail/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runReminderSweep, type ReminderDeps } from './reminder';

const mailpit = process.env.MAILPIT_URL ?? 'http://localhost:8025';
const key = unsubscribeKey('a-secret-of-the-reminder-tests-0123456789');

const mailer = createMailer({
	host: process.env.SMTP_HOST ?? 'localhost',
	port: Number(process.env.SMTP_PORT ?? 1025),
	secure: false,
	from: 'teach@example.test'
});

/** How many mails a test address has received. The address belongs to the test alone. */
async function mailsTo(address: string): Promise<number> {
	const response = await fetch(
		`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`
	);
	const body = (await response.json()) as { messages_count: number };
	return body.messages_count;
}

// 18:30 in Berlin, 02:30 the next day in Tokyo, 12:30 in New York.
const evening = new Date('2026-12-01T17:30:00Z');
const hour = 3_600_000;

describe('the reminder sweep', () => {
	let database: TestDatabase;
	let deps: ReminderDeps;

	/** A person with one skill that is due, in a course of their own. */
	async function learner(
		options: { timeZone?: string; locale?: 'de' | 'en'; due?: boolean; reminders?: boolean } = {}
	) {
		const email = `reminder-${randomUUID()}@example.test`;
		const [person] = await database.db
			.insert(schema.user)
			.values({
				name: 'Lernende',
				email,
				timeZone: options.timeZone ?? 'Europe/Berlin',
				locale: options.locale ?? 'de'
			})
			.returning();
		const course = await createCourseWithOwner(database.db, {
			ownerId: person!.id,
			title: 'Analysis'
		});
		const skill = await createSkill(database.db, {
			courseId: course.id,
			slug: 'limits',
			name: 'Limits'
		});
		const template = await createItemTemplate(database.db, {
			courseId: course.id,
			answerType: 'choice',
			promptTemplateMd: 'Is it?',
			skills: [{ skillId: skill.id, role: 'primary' }]
		});
		await createItem(database.db, {
			templateId: template.id,
			variantKey: 'v1',
			promptMd: 'Is it?',
			params: { schema_version: 1 },
			expected: { schema_version: 1, correct: ['yes'] },
			checkerSpec: { schema_version: 1, primitive: 'key' },
			choices: {
				schema_version: 1,
				options: [
					{ id: 'yes', text_md: 'Yes' },
					{ id: 'no', text_md: 'No' }
				]
			},
			status: 'active'
		});
		await database.db.insert(schema.skillState).values({
			userId: person!.id,
			skillId: skill.id,
			courseId: course.id,
			status: 'consolidating',
			dueAt: new Date(
				options.due === false ? evening.getTime() + 30 * 24 * hour : evening.getTime() - hour
			),
			counters: { schema_version: 1 } as never,
			// The course's own version: a state of another version is rebuilt from the log first.
			policyVersion: course.policyVersion
		});
		if (options.reminders === false) {
			await database.db
				.update(schema.enrollment)
				.set({ reminders: false })
				.where(eq(schema.enrollment.userId, person!.id));
		}
		return { id: person!.id, email, courseId: course.id };
	}

	beforeAll(async () => {
		database = await createTestDatabase();
		deps = { db: database.db, mailer, origin: 'https://teach.example.org', unsubscribeKey: key };
	});
	afterAll(async () => {
		await database.drop();
	});

	it('sends one mail that says what is due and how long, and never a streak', async () => {
		const person = await learner();
		const since = new Date(Date.now() - 1000);
		const result = await runReminderSweep(deps, evening);
		expect(result.sent).toBeGreaterThanOrEqual(1);

		const message = await waitForMessage(person.email, { since });
		expect(message.subject).toBe('1 Check ist fällig, etwa 2 Minuten.');
		expect(message.locale).toBe('de');
		const everything = `${message.subject}\n${message.text}\n${message.html}`.toLowerCase();
		for (const word of ['streak', 'serie', 'verlier', 'gefahr']) {
			expect(everything).not.toContain(word);
		}
		expect(message.text).toContain(`https://teach.example.org/courses/${person.courseId}/study`);
		const link = /https:\/\/teach\.example\.org\/unsubscribe\/(\S+)/.exec(message.text);
		expect(verifyUnsubscribeToken(key, link![1]!)).toBe(person.id);
	});

	it('sends at most once a day, however often the sweep runs', async () => {
		const person = await learner({ locale: 'en' });
		await runReminderSweep(deps, evening);
		await runReminderSweep(deps, new Date(evening.getTime() + 15 * 60_000));
		await runReminderSweep(deps, new Date(evening.getTime() + hour));
		expect(await mailsTo(person.email)).toBe(1);

		// The next local day is a new day.
		await runReminderSweep(deps, new Date(evening.getTime() + 24 * hour));
		expect(await mailsTo(person.email)).toBe(2);
	});

	it('sends nothing when nothing is due, or the course has reminders off', async () => {
		const nothing = await learner({ due: false });
		const off = await learner({ reminders: false });
		await runReminderSweep(deps, evening);
		expect(await mailsTo(nothing.email)).toBe(0);
		expect(await mailsTo(off.email)).toBe(0);
	});

	it('waits for the time of the person, in their time zone', async () => {
		const tokyo = await learner({ timeZone: 'Asia/Tokyo' });
		const berlin = await learner({ timeZone: 'Europe/Berlin' });
		const newYork = await learner({ timeZone: 'America/New_York' });
		await runReminderSweep(deps, evening);
		// Tokyo: 02:30 of the next day, before 18:00. New York: 12:30. Berlin: 18:30.
		expect(await mailsTo(berlin.email)).toBe(1);
		expect(await mailsTo(tokyo.email)).toBe(0);
		expect(await mailsTo(newYork.email)).toBe(0);
		// Seven hours later it is 18:30 in New York.
		await runReminderSweep(deps, new Date(evening.getTime() + 6 * hour));
		expect(await mailsTo(newYork.email)).toBe(1);
		expect(await mailsTo(berlin.email)).toBe(1);
	});

	it('uses the time that the person chose', async () => {
		const person = await learner();
		await setNotificationSettings(database.db, person.id, {
			dailyReminder: true,
			reminderMinute: 20 * 60
		});
		await runReminderSweep(deps, evening);
		expect(await mailsTo(person.email)).toBe(0);
		await runReminderSweep(deps, new Date(evening.getTime() + 90 * 60_000));
		expect(await mailsTo(person.email)).toBe(1);
	});

	it('stops for good after the person unsubscribed', async () => {
		const person = await learner();
		await runReminderSweep(deps, evening);
		expect(await mailsTo(person.email)).toBe(1);

		expect(await disableDailyReminder(database.db, person.id)).toBe(true);
		for (let day = 1; day <= 3; day += 1) {
			await runReminderSweep(deps, new Date(evening.getTime() + day * 24 * hour));
		}
		expect(await mailsTo(person.email)).toBe(1);
	});

	it('gives the claim back when the mail is refused, and tries again at the next sweep', async () => {
		const person = await learner();
		const refusing: ReminderDeps = {
			...deps,
			mailer: { send: () => Promise.reject(new Error('refused')) }
		};
		const failed = await runReminderSweep(refusing, evening);
		expect(failed.failed).toBeGreaterThanOrEqual(1);
		expect(await mailsTo(person.email)).toBe(0);
		await runReminderSweep(deps, new Date(evening.getTime() + 15 * 60_000));
		expect(await mailsTo(person.email)).toBe(1);
	});
});
