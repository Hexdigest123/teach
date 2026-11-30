import {
	loadNotificationSettings,
	saveNotificationSettings
} from '#lib/server/reminders/settings.ts';
import { reminderDeps } from '#lib/server/sharing/services.ts';
import type { Actions, PageServerLoad } from './$types';

// Each one asks for a signed-in person itself: an action does not run the loads.
export const load: PageServerLoad = async (event) => ({
	notifications: await loadNotificationSettings(reminderDeps(), event)
});

export const actions = {
	default: (event) => saveNotificationSettings(reminderDeps(), event)
} satisfies Actions;
