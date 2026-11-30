import { BETTER_AUTH_SECRET, ORIGIN } from '$app/env/private';
import { unsubscribeKey } from '@teach/mail';
import { actorFromEvent } from '../auth/index.ts';
import type { BoardDeps } from '../board/board.ts';
import { getDb, getMailer } from '../connections.ts';
import type { ReminderDeps } from '../reminders/settings.ts';
import type { SharingDeps } from './members.ts';

/** What the sharing routes use, made on first use: the build has no database to open. */
export function sharingDeps(): SharingDeps {
	return { db: getDb(), mailer: getMailer(), origin: ORIGIN, actorOf: actorFromEvent };
}

export function boardDeps(): BoardDeps {
	return { db: getDb() };
}

export function reminderDeps(): ReminderDeps {
	return { db: getDb(), unsubscribeKey: unsubscribeKey(BETTER_AUTH_SECRET) };
}
