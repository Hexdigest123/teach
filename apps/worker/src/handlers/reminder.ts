import { decideReminder, dueMinutes } from '@teach/core';
import {
	claimReminder,
	confirmReminder,
	listReminderCandidates,
	releaseReminder,
	type Db
} from '@teach/db';
import type { InputOf, reminderSweep } from '@teach/jobs';
import { createMailer, signUnsubscribeToken, unsubscribeKey, type Mailer } from '@teach/mail';
import { parseEnv } from '@teach/config';
import type { JobHandler } from '../handler';

export interface ReminderDeps {
	db: Db;
	mailer: Pick<Mailer, 'send'>;
	/** The address of the site, without a trailing slash. */
	origin: string;
	/** `unsubscribeKey(BETTER_AUTH_SECRET)`: the key the web app verifies the links with. */
	unsubscribeKey: string;
}

export interface SweepResult {
	considered: number;
	sent: number;
	failed: number;
}

/**
 * Sends the reminder of the day to everyone whose time has come. A person is mailed only when
 * checks are due, only on or after the time they chose (within three hours of it), and at most
 * once per local day: the day is claimed in `reminder_log` before the mail goes out, so that two
 * sweeps at once, or the same slot run twice, still make one mail. A person who unsubscribed is
 * not a candidate at all. A mail the server refuses gives the claim back so that a later sweep of
 * the same day tries again; the failure is counted, and logged without the address.
 *
 * The text says what is due and how long it takes. It never mentions a streak.
 */
export async function runReminderSweep(deps: ReminderDeps, now: Date): Promise<SweepResult> {
	const candidates = await listReminderCandidates(deps.db, now);
	const result: SweepResult = { considered: candidates.length, sent: 0, failed: 0 };
	for (const person of candidates) {
		const decision = decideReminder({
			enabled: true,
			reminderMinute: person.reminderMinute,
			timeZone: person.timeZone,
			now,
			lastSentDay: person.lastSentDay,
			dueCount: person.dueCount
		});
		if (!decision.send) continue;
		if (!(await claimReminder(deps.db, person.userId, decision.day, person.dueCount))) continue;
		try {
			const token = signUnsubscribeToken(deps.unsubscribeKey, person.userId);
			await deps.mailer.send({
				to: person.email,
				kind: 'daily-reminder',
				locale: person.locale,
				data: {
					dueCount: person.dueCount,
					minutes: dueMinutes(person.dueCount),
					link: `${deps.origin}/courses/${person.courseId}/study`,
					unsubscribeLink: `${deps.origin}/unsubscribe/${token}`
				}
			});
			await confirmReminder(deps.db, person.userId, decision.day, now);
			result.sent += 1;
		} catch (error) {
			result.failed += 1;
			await releaseReminder(deps.db, person.userId, decision.day);
			// The kind of error alone: a message could hold the address.
			console.error(
				JSON.stringify({
					level: 'error',
					event: 'reminder_mail_failed',
					reason: error instanceof Error ? error.name : 'unknown'
				})
			);
		}
	}
	return result;
}

let shared: ReminderDeps | undefined;

/** The mail server, the site address and the key of the links at their places in the environment. */
export function reminderDepsFromEnvironment(
	db: Db,
	env: NodeJS.ProcessEnv = process.env
): ReminderDeps {
	if (shared === undefined || shared.db !== db) {
		const settings = parseEnv(env, [
			'ORIGIN',
			'BETTER_AUTH_SECRET',
			'SMTP_HOST',
			'SMTP_PORT',
			'SMTP_SECURE',
			'SMTP_USER',
			'SMTP_PASS',
			'MAIL_FROM'
		]);
		shared = {
			db,
			origin: settings.ORIGIN.replace(/\/+$/, ''),
			unsubscribeKey: unsubscribeKey(settings.BETTER_AUTH_SECRET),
			mailer: createMailer({
				host: settings.SMTP_HOST,
				port: settings.SMTP_PORT,
				secure: settings.SMTP_SECURE,
				user: settings.SMTP_USER,
				pass: settings.SMTP_PASS,
				from: settings.MAIL_FROM
			})
		};
	}
	return shared;
}

/**
 * The job of a quarter of an hour. A mail that fails makes the job fail, so that the queue runs
 * the sweep again after a wait; the people who were mailed already are not mailed twice.
 */
export function createReminderSweepHandler(
	depsOf: (db: Db) => ReminderDeps,
	clock: () => Date = () => new Date()
): JobHandler<InputOf<typeof reminderSweep>> {
	return async (context) => {
		const result = await runReminderSweep(depsOf(context.db), clock());
		if (result.failed > 0) throw new Error(`${result.failed} reminder mails were not sent`);
		await context.commit();
	};
}

export const reminderSweepHandler = createReminderSweepHandler((db) =>
	reminderDepsFromEnvironment(db)
);
