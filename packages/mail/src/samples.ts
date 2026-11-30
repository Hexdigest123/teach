import type { MessageData } from './types';

/**
 * One filled-in example of every message. A new message kind cannot be added
 * without an example here, because of `satisfies MessageData`, and the tests
 * that render every kind (the colours in Chromium, the markup) read this list,
 * so a new kind is covered by them without touching them.
 */
export const sampleData = {
	invitation: {
		inviterName: 'Anna Beispiel',
		link: 'https://teach.example.org/invitation/Xk3j9Zq2?ref=mail&lang=de',
		expiresAt: new Date('2026-12-07T13:05:00Z'),
		timeZone: 'Europe/Berlin'
	},
	'sign-in-code': { code: '483920', expiresInMinutes: 10 },
	'new-passkey': {
		deviceName: 'Annas Laptop',
		at: new Date('2026-12-07T13:05:00Z'),
		timeZone: 'Europe/Berlin',
		settingsLink: 'https://teach.example.org/settings'
	},
	'code-sign-in': {
		at: new Date('2026-12-07T13:05:00Z'),
		timeZone: 'Europe/Berlin',
		settingsLink: 'https://teach.example.org/settings'
	},
	'email-changed': {
		oldAddress: 'anna.beispiel@alt.example.org',
		newAddress: 'anna@neu.example.org',
		at: new Date('2026-12-07T13:05:00Z'),
		timeZone: 'Europe/Berlin'
	},
	'course-invitation': {
		inviterName: 'Anna Beispiel',
		courseTitle: 'Analysis I',
		role: 'learner',
		link: 'https://teach.example.org/courses/join/Xk3j9Zq2',
		expiresAt: new Date('2026-12-07T13:05:00Z'),
		timeZone: 'Europe/Berlin'
	},
	'daily-reminder': {
		dueCount: 4,
		minutes: 9,
		link: 'https://teach.example.org/',
		unsubscribeLink: 'https://teach.example.org/unsubscribe/3f1c9d2e.abcdef'
	},
	'course-processed': {
		courseTitle: 'Lineare Algebra I',
		link: 'https://teach.example.org/courses/0192a3b4-0000-7000-8000-000000000001/review/graph',
		skills: 24,
		pagesToCheck: 3,
		failed: 0
	}
} satisfies MessageData;
