import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { MailError, createMailer, renderMessage } from './index';
import type { MailLocale, MailMessage, MessageData, MessageKind } from './index';
import { extractCode, extractLink, waitForMessage } from './testing';

// These tests send through the SMTP port of Mailpit and read the messages back
// through its API, as the development stack and the CI workflow provide them.
// Every test writes to an address of its own and looks only at that address.

const at = new Date('2026-12-07T13:05:00Z');
const config = { host: 'localhost', port: 1025, secure: false, from: 'teach@localhost' };

const mailer = createMailer(config);
afterAll(() => mailer.close());

function address(label: string): string {
	return `${label}-${randomUUID()}@example.test`;
}

const samples = {
	invitation: {
		inviterName: 'Anna Beispiel',
		link: 'https://teach.example.org/invitation/Xk3j9Zq2?ref=mail&lang=de',
		expiresAt: at,
		timeZone: 'Europe/Berlin'
	},
	'sign-in-code': { code: '483920', expiresInMinutes: 10 },
	'new-passkey': {
		deviceName: 'Annas Laptop',
		at,
		timeZone: 'Europe/Berlin',
		settingsLink: 'https://teach.example.org/settings'
	},
	'code-sign-in': {
		at,
		timeZone: 'Europe/Berlin',
		settingsLink: 'https://teach.example.org/settings'
	},
	'email-changed': {
		oldAddress: 'anna.beispiel@alt.example.org',
		newAddress: 'anna@neu.example.org',
		at,
		timeZone: 'Europe/Berlin'
	},
	'course-invitation': {
		inviterName: 'Anna Beispiel',
		courseTitle: 'Analysis I',
		role: 'editor',
		link: 'https://teach.example.org/courses/join/Xk3j9Zq2',
		expiresAt: at,
		timeZone: 'Europe/Berlin'
	},
	'daily-reminder': {
		dueCount: 1,
		minutes: 2,
		link: 'https://teach.example.org/',
		unsubscribeLink: 'https://teach.example.org/unsubscribe/3f1c9d2e.abcdef'
	},
	'course-processed': {
		courseTitle: 'Lineare Algebra I',
		link: 'https://teach.example.org/courses/c1/review/graph',
		skills: 24,
		pagesToCheck: 3,
		failed: 0
	}
} satisfies MessageData;

const kinds = Object.keys(samples) as MessageKind[];
const locales: MailLocale[] = ['de', 'en'];

function messageOf<K extends MessageKind>(
	to: string,
	kind: K,
	locale: MailLocale,
	data: MessageData[K] = samples[kind]
): MailMessage<K> {
	return { to, kind, locale, data };
}

describe('verify', () => {
	it('connects to Mailpit', async () => {
		await expect(mailer.verify()).resolves.toBeUndefined();
	});
});

describe.each(locales.flatMap((locale) => kinds.map((kind) => [locale, kind] as const)))(
	'send %s %s',
	(locale, kind) => {
		it('delivers both parts, the subject, the sender and the language', async () => {
			const to = address(`${kind}-${locale}`);
			await mailer.send(messageOf(to, kind, locale));
			const received = await waitForMessage(to);
			const rendered = renderMessage(kind, locale, samples[kind]);

			expect(received.to).toEqual([to]);
			expect(received.cc).toEqual([]);
			expect(received.bcc).toEqual([]);
			expect(received.from).toBe('teach@localhost');
			expect(received.subject).toBe(rendered.subject);
			expect(received.text).toBe(rendered.text);
			expect(received.html).toBe(rendered.html);
			expect(received.locale).toBe(locale);
		});
	}
);

describe('what a test can read back', () => {
	it.each(locales)('the sign-in code in %s', async (locale) => {
		const to = address('code');
		await mailer.send(messageOf(to, 'sign-in-code', locale));
		const received = await waitForMessage(to);
		expect(extractCode(received)).toBe('483920');
	});

	it.each(locales)('the invitation link in %s', async (locale) => {
		const to = address('invitation');
		await mailer.send(messageOf(to, 'invitation', locale));
		const received = await waitForMessage(to);
		expect(extractLink(received, { startsWith: 'https://teach.example.org/invitation/' })).toBe(
			samples.invitation.link
		);
	});

	it('only the message that arrived after a given moment', async () => {
		const to = address('twice');
		await mailer.send(
			messageOf(to, 'sign-in-code', 'en', { code: '111111', expiresInMinutes: 10 })
		);
		const first = await waitForMessage(to);
		expect(extractCode(first)).toBe('111111');

		const since = new Date();
		await mailer.send(
			messageOf(to, 'sign-in-code', 'en', { code: '222222', expiresInMinutes: 10 })
		);
		const second = await waitForMessage(to, { since });
		expect(extractCode(second)).toBe('222222');
		expect(second.id).not.toBe(first.id);
	});

	it('only the message with a given subject', async () => {
		const to = address('subjects');
		await mailer.send(messageOf(to, 'sign-in-code', 'de'));
		await mailer.send(messageOf(to, 'new-passkey', 'de'));
		const passkey = await waitForMessage(to, { subject: /Passkey/ });
		expect(passkey.subject).toBe('Neuer Passkey für dein teach-Konto');
		const exact = await waitForMessage(to, { subject: 'Dein Anmeldecode für teach' });
		expect(extractCode(exact)).toBe('483920');
	});

	it('not the message of another recipient', async () => {
		const mine = address('mine');
		const other = address('other');
		await mailer.send(
			messageOf(other, 'sign-in-code', 'de', { code: '999999', expiresInMinutes: 10 })
		);
		await mailer.send(
			messageOf(mine, 'sign-in-code', 'de', { code: '123456', expiresInMinutes: 10 })
		);
		expect(extractCode(await waitForMessage(mine))).toBe('123456');
		expect(extractCode(await waitForMessage(other))).toBe('999999');
	});

	it('nothing for an address that received nothing', async () => {
		await expect(waitForMessage(address('nobody'), { timeoutMs: 300 })).rejects.toThrow(
			/No message to .* arrived within 300 ms/
		);
	});
});

describe('header injection', () => {
	it('refuses a recipient that smuggles in a second one, and sends nothing', async () => {
		const to = address('victim');
		const smuggled = address('smuggled');
		await expect(
			mailer.send(messageOf(`${to}\r\nBcc: ${smuggled}`, 'sign-in-code', 'en'))
		).rejects.toBeInstanceOf(MailError);
		await expect(waitForMessage(to, { timeoutMs: 300 })).rejects.toThrow();
		await expect(waitForMessage(smuggled, { timeoutMs: 300 })).rejects.toThrow();
	});

	it('keeps a name with line breaks from adding headers or recipients', async () => {
		const to = address('invitee');
		const smuggled = address('smuggled');
		await mailer.send(
			messageOf(to, 'invitation', 'en', {
				...samples.invitation,
				inviterName: `Anna\r\nBcc: ${smuggled}\r\nSubject: Hijacked`
			})
		);
		const received = await waitForMessage(to);
		expect(received.subject).not.toMatch(/[\r\n]/);
		expect(received.subject).toContain('invited you to teach');
		expect(received.subject).not.toBe('Hijacked');
		expect(received.to).toEqual([to]);
		expect(received.bcc).toEqual([]);
		await expect(waitForMessage(smuggled, { timeoutMs: 300 })).rejects.toThrow();
	});

	it('delivers the markup of a name as text, not as markup', async () => {
		const to = address('markup');
		await mailer.send(
			messageOf(to, 'new-passkey', 'de', {
				...samples['new-passkey'],
				deviceName: '<script>alert(1)</script>'
			})
		);
		const received = await waitForMessage(to);
		expect(received.html).not.toContain('<script>');
		expect(received.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
	});
});

describe('configuration', () => {
	it('refuses a message without connecting when the data is unusable', async () => {
		const to = address('unusable');
		await expect(
			mailer.send(
				messageOf(to, 'invitation', 'de', { ...samples.invitation, link: 'javascript:alert(1)' })
			)
		).rejects.toMatchObject({ name: 'MailError', reason: 'invalid-data' });
		await expect(waitForMessage(to, { timeoutMs: 300 })).rejects.toThrow();
	});

	it('refuses a sender that is not an address', () => {
		expect(() => createMailer({ ...config, from: 'Teach <teach@localhost>' })).toThrow(MailError);
	});
});
