import { fail, type RequestEvent } from '@sveltejs/kit';
import { formatTimeOfDay, parseTimeOfDay } from '@teach/core';
import {
	disableDailyReminder,
	getNotificationSettings,
	recordAudit,
	setNotificationSettings,
	type Db
} from '@teach/db';
import { verifyUnsubscribeToken } from '@teach/mail';
import { requireUser, type GuardEvent } from '../auth/guard.ts';

export interface ReminderDeps {
	db: Db;
	/** The key of the unsubscribe links: `unsubscribeKey(BETTER_AUTH_SECRET)`. */
	unsubscribeKey: string;
}

/** The mail settings of the signed-in person. */
export async function loadNotificationSettings(deps: ReminderDeps, event: GuardEvent) {
	const user = requireUser(event);
	const settings = await getNotificationSettings(deps.db, user.id);
	return {
		dailyReminder: settings.dailyReminder,
		time: formatTimeOfDay(settings.reminderMinute),
		timeZone: user.timeZone
	};
}

export type NotificationsProblem = 'invalid_time';

export async function saveNotificationSettings(
	deps: ReminderDeps,
	event: Pick<RequestEvent, 'locals' | 'url' | 'request' | 'isDataRequest'>
) {
	const user = requireUser(event);
	const data = await event.request.formData();
	const time = data.get('time');
	const minute = typeof time === 'string' ? parseTimeOfDay(time) : null;
	if (minute === null) {
		return fail(400, { problem: 'invalid_time' as const, values: { time: '' } });
	}
	await setNotificationSettings(deps.db, user.id, {
		dailyReminder: data.get('dailyReminder') === 'on',
		reminderMinute: minute
	});
	return { saved: true as const };
}

/** What the page behind an unsubscribe link says: whether the link is one of ours. */
export function loadUnsubscribe(deps: ReminderDeps, token: string) {
	return { valid: verifyUnsubscribeToken(deps.unsubscribeKey, token) !== null };
}

/**
 * Switches the daily reminder of the person of the link off. Switching it on again is a setting
 * of a signed-in person; the link can only stop mail.
 */
export async function unsubscribe(deps: ReminderDeps, token: string) {
	const userId = verifyUnsubscribeToken(deps.unsubscribeKey, token);
	if (userId === null) return fail(404, { problem: 'unknown' as const });
	if (await disableDailyReminder(deps.db, userId)) {
		await recordAudit(deps.db, {
			actorId: userId,
			action: 'notification.unsubscribe',
			entityType: 'user',
			entityId: userId,
			detail: { kind: 'daily_reminder' }
		});
	}
	return { done: true as const };
}
