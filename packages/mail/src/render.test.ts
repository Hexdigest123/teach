import { describe, expect, it } from 'vitest';
import { MailError, renderMessage } from './index';
import type { MailLocale, MessageData, MessageKind } from './index';

const at = new Date('2026-12-07T13:05:00Z');
const inviteLink = 'https://teach.example.org/invitation/Xk3j9Zq2?ref=mail&lang=de';
const settingsLink = 'https://teach.example.org/settings';
const courseLink = 'https://teach.example.org/courses/join/Xk3j9Zq2';
const appLink = 'https://teach.example.org/study';
const unsubscribeLink = 'https://teach.example.org/unsubscribe/3f1c9d2e.abcdef';

const samples = {
	invitation: { inviterName: 'Anna Beispiel', link: inviteLink, expiresAt: at },
	'sign-in-code': { code: '483920', expiresInMinutes: 10 },
	'new-passkey': { deviceName: 'Annas Laptop', at, settingsLink },
	'code-sign-in': { at, settingsLink },
	'email-changed': {
		oldAddress: 'anna.beispiel@alt.example.org',
		newAddress: 'anna@neu.example.org',
		at
	},
	'course-invitation': {
		inviterName: 'Anna Beispiel',
		courseTitle: 'Analysis I',
		role: 'learner',
		link: courseLink,
		expiresAt: at
	},
	'daily-reminder': { dueCount: 4, minutes: 9, link: appLink, unsubscribeLink: unsubscribeLink },
	'course-processed': {
		courseTitle: 'Lineare Algebra I',
		link: 'https://teach.example.org/courses/c1/review/graph',
		skills: 24,
		pagesToCheck: 3,
		failed: 0
	}
} satisfies MessageData;

const links: Record<MessageKind, string[]> = {
	invitation: [inviteLink],
	'sign-in-code': [],
	'new-passkey': [settingsLink],
	'code-sign-in': [settingsLink],
	'email-changed': [],
	'course-invitation': [courseLink],
	'daily-reminder': [appLink, unsubscribeLink],
	'course-processed': ['https://teach.example.org/courses/c1/review/graph']
};

const kinds = Object.keys(samples) as MessageKind[];
const locales: MailLocale[] = ['de', 'en'];
const combinations = locales.flatMap((locale) => kinds.map((kind) => [locale, kind] as const));

// Characters that are written out so that the source stays readable.
const lineSeparator = String.fromCharCode(0x2028);
const rightToLeftOverride = String.fromCharCode(0x202e);

function render<K extends MessageKind>(
	kind: K,
	locale: MailLocale,
	data: MessageData[K] = samples[kind]
) {
	return renderMessage(kind, locale, data);
}

function unescapeHtml(value: string): string {
	return value
		.replaceAll('&lt;', '<')
		.replaceAll('&gt;', '>')
		.replaceAll('&quot;', '"')
		.replaceAll('&#39;', "'")
		.replaceAll('&amp;', '&');
}

function urlsIn(value: string): string[] {
	return (value.match(/https?:\/\/[^\s"'<>]+/g) ?? []).map(unescapeHtml);
}

function hrefsIn(html: string): string[] {
	return [...html.matchAll(/href="([^"]*)"/g)].map((match) => unescapeHtml(match[1] ?? ''));
}

function catchMailError(run: () => unknown): MailError {
	try {
		run();
	} catch (error) {
		if (error instanceof MailError) return error;
		throw error;
	}
	throw new Error('expected a MailError');
}

describe.each(combinations)('%s %s', (locale, kind) => {
	const message = render(kind, locale);
	const everything = [message.subject, message.text, message.html].join('\n');

	it('has a subject, a text part and an HTML part', () => {
		expect(message.subject.length).toBeGreaterThan(0);
		expect(message.text.length).toBeGreaterThan(0);
		expect(message.html.length).toBeGreaterThan(0);
	});

	it('keeps the subject on one line', () => {
		expect(message.subject).toMatch(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
	});

	it('contains no emoji and no exclamation mark', () => {
		expect(everything).not.toMatch(/\p{Extended_Pictographic}/u);
		// The style block says "!important" and the document starts with "<!doctype".
		const shown = everything.replace(/<style>[\s\S]*?<\/style>/, '').replace('<!doctype html>', '');
		expect(shown).not.toContain('!');
	});

	it('is a complete HTML document in the language of the message', () => {
		expect(message.html).toMatch(/^<!doctype html>\n<html lang="(de|en)">/);
		expect(message.html).toContain(`<html lang="${locale}">`);
		expect(message.html).toContain('<meta charset="utf-8">');
		expect(message.html).toContain(`<title>${message.subject}</title>`);
		expect(message.html).toContain('</html>');
	});

	it('loads nothing from outside and tracks nothing', () => {
		expect(message.html).not.toMatch(/<(img|link|script|iframe|object|embed|video|audio|svg)\b/i);
		expect(message.html).not.toMatch(/\bsrc\s*=/i);
		expect(message.html).not.toMatch(/@import|url\(|expression\(|behavior:|javascript:/i);
		expect(message.html.match(/<style>/g)).toHaveLength(1);
	});

	it('says that it supports both colour schemes', () => {
		expect(message.html).toContain('<meta name="color-scheme" content="light dark">');
		expect(message.html).toContain('<meta name="supported-color-schemes" content="light dark">');
	});

	it('contains no markup in the text part', () => {
		expect(message.text).not.toMatch(/<\/?[a-z][^>]*>/i);
		expect(message.text.endsWith('\n')).toBe(true);
	});

	it('is the same every time', () => {
		expect(render(kind, locale)).toEqual(message);
	});

	it('contains exactly the expected links and no others', () => {
		const expected = new Set(links[kind]);
		expect(new Set(urlsIn(message.text))).toEqual(expected);
		expect(new Set(urlsIn(message.html))).toEqual(expected);
		expect(new Set(hrefsIn(message.html))).toEqual(expected);
		expect(message.html).not.toMatch(/mailto:|tel:|www\./i);
	});
});

describe.each(combinations.filter(([, kind]) => links[kind].length > 0))(
	'%s %s links',
	(locale, kind) => {
		const message = render(kind, locale);

		it('shows each link in the text part once', () => {
			for (const link of links[kind]) {
				expect(message.text.split(link)).toHaveLength(2);
			}
		});

		it('has a button and a visible plain link in the HTML part', () => {
			for (const link of links[kind]) {
				const escaped = link.replaceAll('&', '&amp;');
				expect(message.html.split(`href="${escaped}"`)).toHaveLength(3);
				expect(message.html).toContain(`>${escaped}</a>`);
			}
		});
	}
);

const text = (locale: MailLocale) => kinds.map((kind) => render(kind, locale).text).join('\n');

describe('form of address', () => {
	it('is the informal du in German', () => {
		expect(text('de')).toMatch(/\b(du|dich|dein|deine|deinem|deinen|deines|deiner)\b/i);
		expect(text('de')).not.toMatch(/\b(Sie|Ihr|Ihre|Ihrem|Ihren|Ihrer|Ihnen)\b/);
	});

	it('is plain English in English', () => {
		expect(text('en')).toMatch(/\byou\b/);
		expect(text('en')).not.toMatch(/\b(du|dich|dein|deine|und|nicht)\b/);
	});
});

describe('invitation', () => {
	it.each([
		['de', 'Anna Beispiel lädt dich zu teach ein', 'Anna Beispiel hat dich zu teach eingeladen.'],
		['en', 'Anna Beispiel invited you to teach', 'Anna Beispiel invited you to teach.']
	] as const)('names the inviter in %s', (locale, subject, sentence) => {
		const message = render('invitation', locale);
		expect(message.subject).toBe(subject);
		expect(message.text).toContain(sentence);
		expect(message.html).toContain(sentence);
	});

	it.each([
		['de', 'Einladung zu teach', 'Du wurdest zu teach eingeladen.'],
		['en', 'Invitation to teach', 'You have been invited to teach.']
	] as const)('uses neutral wording without an inviter in %s', (locale, subject, sentence) => {
		const message = render('invitation', locale, { ...samples.invitation, inviterName: null });
		expect(message.subject).toBe(subject);
		expect(message.text).toContain(sentence);
		expect(message.text).not.toMatch(/null|undefined/);
	});

	it.each([
		['de', '7. Dezember 2026 um 13:05 Uhr (UTC)', 'nur einmal'],
		['en', 'December 7, 2026 at 1:05 PM (UTC)', 'used once']
	] as const)('states the expiry, the zone and single use in %s', (locale, expiry, once) => {
		const message = render('invitation', locale);
		expect(message.text).toContain(expiry);
		expect(message.html).toContain(expiry);
		expect(message.text).toContain(once);
	});

	it.each([
		['de', '7. Dezember 2026 um 14:05 Uhr (Europe/Berlin)'],
		['en', 'December 7, 2026 at 2:05 PM (Europe/Berlin)']
	] as const)('formats the expiry in the given time zone in %s', (locale, expiry) => {
		const message = render('invitation', locale, {
			...samples.invitation,
			timeZone: 'Europe/Berlin'
		});
		expect(message.text).toContain(expiry);
	});

	it('uses the date in the time zone when it differs from the date in UTC', () => {
		const late = new Date('2026-12-07T23:30:00Z');
		const message = render('invitation', 'de', {
			...samples.invitation,
			expiresAt: late,
			timeZone: 'Europe/Berlin'
		});
		expect(message.text).toContain('8. Dezember 2026 um 00:30 Uhr (Europe/Berlin)');
	});

	it('says when it expires and that the invitation can be ignored', () => {
		expect(render('invitation', 'de').text).toContain('ignoriere diese E-Mail');
		expect(render('invitation', 'en').text).toContain('ignore this email');
	});
});

describe('sign-in code', () => {
	it.each(locales)('shows the code on a line of its own in %s', (locale) => {
		const message = render('sign-in-code', locale);
		expect(message.text.split('\n')).toContain('483920');
		expect(message.html).toContain('>483920</td>');
	});

	it.each(locales)('keeps the code out of the subject in %s', (locale) => {
		expect(render('sign-in-code', locale).subject).not.toContain('483920');
	});

	it.each([
		['de', 10, '10 Minuten gültig'],
		['de', 1, '1 Minute gültig'],
		['en', 10, 'for 10 minutes.'],
		['en', 1, 'for 1 minute.']
	] as const)('states how long the code is valid in %s for %i', (locale, minutes, phrase) => {
		const message = render('sign-in-code', locale, { code: '483920', expiresInMinutes: minutes });
		expect(message.text).toContain(phrase);
		expect(message.html).toContain(phrase);
	});

	it('says the message can be ignored if no code was requested', () => {
		expect(render('sign-in-code', 'de').text).toContain('Du hast keinen Code angefordert?');
		expect(render('sign-in-code', 'de').text).toContain('ignoriere diese E-Mail');
		expect(render('sign-in-code', 'en').text).toContain(
			'If you did not request a code, ignore this email'
		);
	});

	it('accepts a code with letters', () => {
		expect(render('sign-in-code', 'en', { code: 'K7M2QX', expiresInMinutes: 10 }).text).toContain(
			'K7M2QX'
		);
	});
});

describe.each([
	['new-passkey', 'was added to your account', 'wurde der Passkey'],
	[
		'code-sign-in',
		'signed in to your account with an email code',
		'mit einem E-Mail-Code bei deinem Konto angemeldet'
	]
] as const)('%s', (kind, englishEvent, germanEvent) => {
	it.each([
		['de', '7. Dezember 2026 um 13:05 Uhr (UTC)', germanEvent, 'Administration'],
		['en', 'December 7, 2026 at 1:05 PM (UTC)', englishEvent, 'administrator']
	] as const)(
		'states what happened, when and who to ask in %s',
		(locale, when, event, administrator) => {
			const message = render(kind, locale);
			for (const part of [message.text, message.html]) {
				expect(part).toContain(when);
				expect(part).toContain(event);
				expect(part).toContain(administrator);
				expect(part).toContain(settingsLink);
			}
		}
	);

	it('formats the time in the given time zone', () => {
		const message = render(kind, 'de', { ...samples[kind], timeZone: 'America/New_York' });
		expect(message.text).toContain('7. Dezember 2026 um 08:05 Uhr (America/New_York)');
	});

	it('falls back to UTC for a time zone that does not exist and says so', () => {
		const message = render(kind, 'en', { ...samples[kind], timeZone: 'Mars/Olympus_Mons' });
		expect(message.text).toContain('December 7, 2026 at 1:05 PM (UTC)');
	});
});

describe('new passkey', () => {
	it.each([
		['de', 'wurde der Passkey „Annas Laptop“ zu deinem Konto hinzugefügt'],
		['en', 'the passkey “Annas Laptop” was added to your account']
	] as const)('names the device in %s', (locale, sentence) => {
		expect(render('new-passkey', locale).text).toContain(sentence);
		expect(render('new-passkey', locale).html).toContain(sentence);
	});

	it.each([
		['de', 'wurde ein Passkey zu deinem Konto hinzugefügt'],
		['en', 'a passkey was added to your account']
	] as const)('leaves the device out when there is no name in %s', (locale, sentence) => {
		const message = render('new-passkey', locale, { ...samples['new-passkey'], deviceName: null });
		expect(message.text).toContain(sentence);
		expect(message.text).not.toMatch(/null|undefined|„|“/);
	});
});

describe('email address changed', () => {
	const sample = samples['email-changed'];

	it.each([
		[
			'de',
			'7. Dezember 2026 um 13:05 Uhr (UTC)',
			'von anna.beispiel@alt.example.org auf anna@neu.example.org geändert',
			'sofort an die Administration'
		],
		[
			'en',
			'December 7, 2026 at 1:05 PM (UTC)',
			'from anna.beispiel@alt.example.org to anna@neu.example.org',
			'contact the teach administrator at once'
		]
	] as const)(
		'names both addresses and the time, and says who to ask if it was not expected, in %s',
		(locale, when, change, ask) => {
			const message = render('email-changed', locale);
			for (const part of [message.text, message.html]) {
				expect(part).toContain(when);
				expect(part).toContain(change);
				expect(part).toContain(ask);
			}
		}
	);

	it.each(locales)('says that it went to both addresses, in %s', (locale) => {
		const { text } = render('email-changed', locale);
		expect(text).toMatch(
			locale === 'de' ? /alte und an die neue Adresse/ : /old and to the new address/
		);
	});

	it('formats the time in the time zone of the person, and falls back to UTC for one that does not exist', () => {
		expect(
			render('email-changed', 'de', { ...sample, timeZone: 'America/New_York' }).text
		).toContain('7. Dezember 2026 um 08:05 Uhr (America/New_York)');
		expect(
			render('email-changed', 'en', { ...sample, timeZone: 'Mars/Olympus_Mons' }).text
		).toContain('December 7, 2026 at 1:05 PM (UTC)');
	});

	it('keeps both addresses out of the subject, so that they cannot reach a header', () => {
		for (const locale of locales) {
			const { subject } = render('email-changed', locale);
			expect(subject).not.toContain('@');
			expect(subject).toMatch(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
		}
	});

	it.each(locales)(
		'escapes what is allowed in an address in the HTML part, and keeps it in the text part in %s',
		(locale) => {
			const message = render('email-changed', locale, {
				...sample,
				oldAddress: "o'brien&co@alt.example.org",
				newAddress: 'a+b=c@neu.example.org'
			});
			expect(message.text).toContain("o'brien&co@alt.example.org");
			expect(message.html).toContain('o&#39;brien&amp;co@alt.example.org');
			expect(message.html).not.toContain("o'brien&co");
		}
	);

	it.each([
		['an empty address', ''],
		['text that is no address', 'anna'],
		['a space in the address', 'anna beispiel@example.org'],
		['angle brackets', '<anna@example.org>'],
		['a display name', 'Anna <anna@example.org>'],
		['a quote', 'a"b@example.org'],
		['a line break', 'anna@example.org\nBcc: eve@example.org'],
		['a carriage return', 'anna@example.org\r'],
		['a tab', 'anna@example.org\t'],
		['a line separator', `anna${lineSeparator}@example.org`],
		['a right-to-left override', `anna@${rightToLeftOverride}example.org`],
		['two addresses', 'a@example.org@b@example.org'],
		['an address that is too long', `${'a'.repeat(250)}@example.org`]
	])('rejects %s, for the old and for the new address, without repeating it', (_name, address) => {
		for (const field of ['oldAddress', 'newAddress'] as const) {
			const error = catchMailError(() =>
				render('email-changed', 'en', { ...sample, [field]: address })
			);
			expect(error.reason).toBe('invalid-data');
			expect(error.message).toBe(`${field} is not a valid email address`);
			expect(error.message).not.toContain('Bcc');
		}
	});

	it('rejects a date that is not a date', () => {
		expect(
			catchMailError(() => render('email-changed', 'de', { ...sample, at: new Date('not a date') }))
				.reason
		).toBe('invalid-data');
	});
});

describe('escaping', () => {
	const markup = `<script>alert("x")</script> & 'Co' <b>fett</b>`;

	it('escapes the inviter name in the HTML part and leaves it as written in the text part', () => {
		const message = render('invitation', 'de', { ...samples.invitation, inviterName: markup });
		expect(message.html).not.toContain('<script>');
		expect(message.html).not.toContain('<b>fett');
		expect(message.html).toContain(
			'&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;Co&#39; &lt;b&gt;fett&lt;/b&gt;'
		);
		expect(message.text).toContain(markup.slice(0, 40));
		expect(message.subject).toContain('<script>');
	});

	it('escapes the device name, including an attempt to break out of a tag', () => {
		const deviceName = `"><img src=x onerror=alert(1)>`;
		for (const locale of locales) {
			const message = render('new-passkey', locale, { ...samples['new-passkey'], deviceName });
			expect(message.html).not.toMatch(/<img/i);
			expect(message.html).toContain('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;');
		}
	});

	it('escapes the subject inside the title', () => {
		const message = render('invitation', 'en', {
			...samples.invitation,
			inviterName: '</title><b>'
		});
		expect(message.html).toContain('<title>&lt;/title&gt;&lt;b&gt; invited you to teach</title>');
	});

	it('escapes the link in the attribute and in the visible text', () => {
		const link = 'https://teach.example.org/i?a="x"&b=<y>&c=\'z\'';
		const message = render('invitation', 'de', { ...samples.invitation, link });
		const normalised = new URL(link).href;
		expect(normalised).not.toMatch(/["<>]/);
		expect(message.text).toContain(normalised);
		const attribute = normalised.replaceAll('&', '&amp;').replaceAll("'", '&#39;');
		expect(message.html).toContain(`href="${attribute}"`);
		expect(hrefsIn(message.html)).toEqual([normalised, normalised]);
	});
});

describe('names cannot break a subject or reorder text', () => {
	it.each([
		['a line feed', 'Anna\nBcc: eve@example.org'],
		['a carriage return and line feed', 'Anna\r\nBcc: eve@example.org'],
		['a Unicode line separator', `Anna${lineSeparator}Bcc: eve@example.org`],
		['a tab and a null byte', `Anna\t${String.fromCharCode(0)}Bcc: eve@example.org`]
	])('turns %s in a name into a space', (_name, inviterName) => {
		const message = render('invitation', 'de', { ...samples.invitation, inviterName });
		expect(message.subject).toBe('Anna Bcc: eve@example.org lädt dich zu teach ein');
		expect(message.subject).not.toMatch(/[\p{Cc}\p{Zl}\p{Zp}]/u);
	});

	it('removes characters that reverse the direction of text', () => {
		const message = render('invitation', 'en', {
			...samples.invitation,
			inviterName: `Anna${rightToLeftOverride}gpj.exe`
		});
		expect(message.subject).not.toContain(rightToLeftOverride);
		expect(message.text).not.toContain(rightToLeftOverride);
		expect(message.html).not.toContain(rightToLeftOverride);
	});

	it('collapses runs of whitespace', () => {
		const message = render('invitation', 'en', {
			...samples.invitation,
			inviterName: '  Anna    B.  '
		});
		expect(message.subject).toBe('Anna B. invited you to teach');
	});

	it('shortens a very long name', () => {
		const message = render('invitation', 'en', {
			...samples.invitation,
			inviterName: 'A'.repeat(500)
		});
		expect(message.subject).toBe(`${'A'.repeat(59)}… invited you to teach`);
	});

	it('does not cut a name in the middle of a character', () => {
		const message = render('invitation', 'en', {
			...samples.invitation,
			inviterName: '\u{1d56c}'.repeat(100)
		});
		expect(message.subject).not.toMatch(/[\ud800-\udfff]/u);
	});

	it.each([
		['an empty string', ''],
		['only spaces', '   '],
		['only control characters', '\r\n\t']
	])('treats %s as no name', (_name, inviterName) => {
		const message = render('invitation', 'en', { ...samples.invitation, inviterName });
		expect(message.subject).toBe('Invitation to teach');
	});
});

describe('data that cannot be used is refused', () => {
	it.each([
		['a script link', 'javascript:alert(1)'],
		['a data link', 'data:text/html,<p>x</p>'],
		['a file link', 'file:///etc/passwd'],
		['an ftp link', 'ftp://teach.example.org/x'],
		['a relative link', '/invitation/abc'],
		['a link without a scheme', 'teach.example.org/invitation/abc'],
		['a link with credentials', 'https://admin:secret@teach.example.org/'],
		['a link with a line break', 'https://teach.example.org/\nBcc: eve@example.org'],
		['an empty link', '']
	])('rejects %s as a link', (_name, link) => {
		const error = catchMailError(() => render('invitation', 'de', { ...samples.invitation, link }));
		expect(error.reason).toBe('invalid-data');
		expect(error.message).toBe('link is not a valid link');
	});

	it('rejects a bad settings link in both messages', () => {
		for (const kind of ['new-passkey', 'code-sign-in'] as const) {
			expect(
				catchMailError(() =>
					render(kind, 'en', { ...samples[kind], settingsLink: 'javascript:alert(1)' })
				).reason
			).toBe('invalid-data');
		}
	});

	it.each([
		['an empty code', ''],
		['a code with a space', '123 456'],
		['a code with markup', '<b>1234'],
		['a code that is too short', '123'],
		['a code that is too long', '1234567890123'],
		['a code with a line break', '123456\n']
	])('rejects %s', (_name, code) => {
		expect(
			catchMailError(() => render('sign-in-code', 'en', { code, expiresInMinutes: 10 })).reason
		).toBe('invalid-data');
	});

	it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects %s minutes', (minutes) => {
		expect(
			catchMailError(() =>
				render('sign-in-code', 'en', { code: '483920', expiresInMinutes: minutes })
			).reason
		).toBe('invalid-data');
	});

	it('rejects a date that is not a date', () => {
		const invalid = new Date('not a date');
		expect(
			catchMailError(() =>
				render('invitation', 'en', { ...samples.invitation, expiresAt: invalid })
			).reason
		).toBe('invalid-data');
		expect(
			catchMailError(() =>
				render('code-sign-in', 'en', { ...samples['code-sign-in'], at: invalid })
			).reason
		).toBe('invalid-data');
	});

	it('rejects a language or a kind that does not exist', () => {
		expect(
			catchMailError(() => renderMessage('invitation', 'fr' as 'de', samples.invitation)).reason
		).toBe('invalid-data');
		expect(
			catchMailError(() =>
				renderMessage('password-reset' as 'invitation', 'de', samples.invitation)
			).reason
		).toBe('invalid-data');
		expect(
			catchMailError(() => renderMessage('toString' as 'invitation', 'de', samples.invitation))
				.reason
		).toBe('invalid-data');
	});
});

describe('the reminder', () => {
	for (const locale of locales) {
		it(`says what is due and how long in ${locale}, and never a streak or a loss`, () => {
			const message = render('daily-reminder', locale);
			const all = `${message.subject}\n${message.text}\n${message.html}`.toLowerCase();
			for (const word of [
				'streak',
				'serie',
				'verlier',
				'lose',
				'lost',
				'danger',
				'gefahr',
				'risk'
			]) {
				expect(all).not.toContain(word);
			}
			expect(message.subject).toMatch(/4/);
			expect(message.subject).toMatch(/9/);
			expect(message.text).toContain(unsubscribeLink);
		});
	}

	it('uses the singular for one check and one minute', () => {
		expect(
			render('daily-reminder', 'en', { dueCount: 1, minutes: 1, link: appLink, unsubscribeLink })
				.subject
		).toBe('1 check is due, about 1 minute.');
		expect(
			render('daily-reminder', 'de', { dueCount: 1, minutes: 1, link: appLink, unsubscribeLink })
				.subject
		).toBe('1 Check ist fällig, etwa 1 Minute.');
	});
});

describe('course-processed', () => {
	const data = samples['course-processed'];

	it('says in both languages that the course waits for review, with the numbers and the link', () => {
		const de = render('course-processed', 'de');
		const en = render('course-processed', 'en');
		expect(de.subject).toBe('„Lineare Algebra I“ ist bereit zur Durchsicht');
		expect(en.subject).toBe('“Lineare Algebra I” is ready for your review');
		expect(de.text).toContain('24 Fertigkeiten wurden gefunden');
		expect(en.text).toContain('3 pages need a second look');
		for (const message of [de, en]) {
			expect(message.text).toContain(data.link);
			expect(hrefsIn(message.html)).toContain(data.link);
		}
	});

	it('asks for attention when a step gave up, and says so in the subject', () => {
		const en = render('course-processed', 'en', { ...data, failed: 2, pagesToCheck: 0 });
		expect(en.subject).toBe('Processing of “Lineare Algebra I” needs your attention');
		expect(en.text).toContain('2 steps');
		expect(en.text).toContain('No page needs a second look');
		expect(render('course-processed', 'de', { ...data, failed: 1 }).text).toContain('1 Schritt');
	});

	it('escapes the title in the markup and keeps line breaks out of the subject', () => {
		const rendered = render('course-processed', 'en', {
			...data,
			courseTitle: '<b>Algebra</b>\r\nBcc: x@example.test'
		});
		expect(rendered.html).not.toContain('<b>Algebra</b>');
		expect(rendered.subject).not.toMatch(/[\r\n]/);
	});

	it('refuses counts that are not counts and links that are not web links', () => {
		expect(() => render('course-processed', 'en', { ...data, skills: -1 })).toThrow();
		expect(() => render('course-processed', 'en', { ...data, failed: 1.5 })).toThrow();
		expect(() =>
			render('course-processed', 'de', { ...data, link: 'javascript:alert(1)' })
		).toThrow();
	});
});
