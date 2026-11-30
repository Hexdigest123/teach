import { loadUnsubscribe, unsubscribe } from '#lib/server/reminders/settings.ts';
import { reminderDeps } from '#lib/server/sharing/services.ts';
import type { Actions, PageServerLoad } from './$types';

// Public: the link carries a signature of the person, and can only stop mail.
export const load: PageServerLoad = (event) => loadUnsubscribe(reminderDeps(), event.params.token);

export const actions = {
	default: (event) => unsubscribe(reminderDeps(), event.params.token)
} satisfies Actions;
