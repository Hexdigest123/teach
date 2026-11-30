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
	}
} satisfies MessageData;
