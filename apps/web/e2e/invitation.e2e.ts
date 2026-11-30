import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { extractLink, waitForMessage } from '@teach/mail/testing';
import { createAccount, ownAddress, signInWithCode, uniqueEmail } from './admin-support.ts';
import {
	accountOf,
	expireInvitation,
	invitationStatus,
	newInvitation
} from './invitation-support.ts';
import {
	addAuthenticator,
	allowAutofill,
	de,
	requestCodeOnPage,
	suppressAutofill
} from './support.ts';

// Needs the Compose stack: PostgreSQL, Redis and Mailpit must be running. Every person,
// address and client address is new in each test, and nothing is deleted. The people open
// the links in browser contexts of their own, as they would on their own devices.

const named = (page: Page) => page.getByLabel('Dein Name');
const accountNav = (page: Page) => page.getByRole('navigation', { name: 'Konto' });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });

/** A browser of its own: no cookies, no passkeys, and a client address that no other test uses. */
async function withVisitor(
	browser: Browser,
	baseURL: string,
	options: { locale?: string; timezoneId?: string; address?: string; javaScript?: boolean },
	run: (page: Page) => Promise<void>
): Promise<void> {
	const context = await browser.newContext({
		baseURL,
		locale: options.locale ?? 'de-DE',
		timezoneId: options.timezoneId,
		javaScriptEnabled: options.javaScript ?? true,
		extraHTTPHeaders: { 'x-forwarded-for': options.address ?? ownAddress() }
	});
	try {
		await run(await context.newPage());
	} finally {
		await context.close();
	}
}

/** Opens the link, enters the name and creates the account. Ends on the welcome page. */
async function accept(page: Page, path: string, name: string): Promise<void> {
	await page.goto(path);
	await expect(heading(page)).toHaveText('Einladung annehmen');
	await named(page).fill(name);
	await page.getByRole('button', { name: 'Konto anlegen' }).click();
	await expect(page).toHaveURL('/welcome');
	await expect(heading(page)).toHaveText(`Willkommen, ${name}`);
}

/** Presses Tab until the element has the focus: what a person without a mouse does. */
async function tabTo(page: Page, target: Locator) {
	for (let presses = 0; presses < 12; presses++) {
		await page.keyboard.press('Tab');
		if (await target.evaluate((element) => element === document.activeElement)) return;
	}
	throw new Error('The keyboard did not reach the element in twelve steps');
}

test.describe('the invitation from the admin to a signed-in person', () => {
	test('invites in the admin area, accepts, adds a passkey, signs out and signs in with it', async ({
		page,
		context,
		browser,
		baseURL
	}) => {
		test.setTimeout(150_000);
		const origin = baseURL ?? '';
		const invitee = uniqueEmail('anna');
		let path = '';

		await test.step('an admin invites an address in the admin area, and the mail has the link', async () => {
			const admin = await createAccount('admin', { name: 'Ada Admin' });
			await signInWithCode(context, origin, admin.email);
			await page.goto('/admin/invitations');
			const form = page.locator('form[action="?/create"]');
			await form.getByLabel('E-Mail-Adresse').fill(invitee);
			await form.getByLabel('Rolle').selectOption('member');
			await form.getByLabel('Sprache der E-Mail').selectOption('de');
			const since = new Date(Date.now() - 2_000);
			await form.getByRole('button', { name: 'Einladung senden' }).click();
			await expect(page.getByRole('status')).toHaveText(
				`Die Einladung an ${invitee} ist unterwegs.`
			);
			const message = await waitForMessage(invitee, { since });
			path = new URL(extractLink(message, { startsWith: `${origin}/invite/` })).pathname;
			expect(path).toMatch(/^\/invite\/[A-Za-z0-9_-]{43}$/);
		});
		const token = path.split('/').at(-1) ?? '';

		await withVisitor(browser, origin, { timezoneId: 'Asia/Tokyo' }, async (visitor) => {
			await suppressAutofill(visitor);
			const authenticator = await addAuthenticator(visitor);

			await test.step('the link shows the invitation and who sent it, and is kept out of caches and referrers', async () => {
				const response = await visitor.goto(path);
				expect(response?.headers()['cache-control']).toBe('no-store');
				expect(response?.headers()['referrer-policy']).toBe('same-origin');
				await expect(heading(visitor)).toHaveText('Einladung annehmen');
				await expect(visitor.getByText('Ada Admin hat dich zu teach eingeladen.')).toBeVisible();
				const address = visitor.getByLabel('E-Mail-Adresse');
				await expect(address).toHaveValue(invitee);
				await expect(address).toHaveJSProperty('readOnly', true);
				await expect(visitor.getByText(/^Der Link gilt bis .+\./)).toBeVisible();
				// The token is in the address bar and nowhere on the page.
				expect(await visitor.content()).not.toContain(token);
			});

			await test.step('the name creates the account, with the language and time zone of the page', async () => {
				// The time zone is filled in when the page is interactive.
				await expect(visitor.locator('input[name="timeZone"]')).toHaveValue('Asia/Tokyo');
				await named(visitor).fill('  Anna Beispiel ');
				await visitor.getByRole('button', { name: 'Konto anlegen' }).click();
				await expect(visitor).toHaveURL('/welcome');
				await expect(heading(visitor)).toHaveText('Willkommen, Anna Beispiel');
				await expect(accountNav(visitor)).toContainText('Anna Beispiel');

				const { account, audit } = await accountOf(invitee);
				expect(account).toMatchObject({
					name: 'Anna Beispiel',
					locale: 'de',
					time_zone: 'Asia/Tokyo',
					email_verified: true,
					role: 'member'
				});
				const accepted = audit.filter((entry) => entry.action === 'invitation.accept');
				expect(accepted).toHaveLength(1);
				expect(accepted[0]?.detail).toMatchObject({ named: true });
				// The name is not in the audit log.
				expect(JSON.stringify(audit)).not.toContain('Anna');
				expect(JSON.stringify(audit)).not.toContain('Beispiel');
				expect(await invitationStatus(token)).toBe('accepted');
			});

			await test.step('the passkey is added on the welcome page, and the page does not come back', async () => {
				await visitor.getByRole('button', { name: 'Passkey hinzufügen' }).click();
				await expect(heading(visitor)).toHaveText('Passkey hinzugefügt');
				expect(await authenticator.credentials()).toHaveLength(1);
				// It is named after the browser unless the person names it.
				const { account, passkeys } = await accountOf(invitee);
				expect(account).toBeDefined();
				expect(passkeys).toHaveLength(1);
				expect(passkeys[0]).toMatch(/\w+ \(\w+\)/);
				await waitForMessage(invitee, { subject: /^Neuer Passkey/ });

				await visitor.getByRole('button', { name: 'Weiter' }).click();
				await expect(visitor).toHaveURL('/');
				await expect(accountNav(visitor)).toContainText('Anna Beispiel');
				// With a passkey there is nothing to offer.
				await visitor.goto('/welcome');
				await expect(visitor).toHaveURL('/');
			});

			await test.step('signing out ends the session, and the passkey signs in again by the button', async () => {
				await accountNav(visitor).getByRole('button', { name: de.signOut }).click();
				await expect(visitor).toHaveURL('/sign-in');
				await expect(accountNav(visitor)).toHaveCount(0);
				await expect(visitor.getByLabel(de.email)).toBeEnabled();
				await visitor.getByRole('button', { name: de.passkeyButton }).click();
				await expect(visitor).toHaveURL('/');
				await expect(accountNav(visitor)).toContainText('Anna Beispiel');
			});

			await test.step('and by the autofill of the email field', async () => {
				await accountNav(visitor).getByRole('button', { name: de.signOut }).click();
				await expect(visitor).toHaveURL('/sign-in');
				await allowAutofill(visitor);
				await visitor.goto('/sign-in');
				await expect(visitor).toHaveURL('/');
				await expect(accountNav(visitor)).toContainText('Anna Beispiel');

				const { account, audit } = await accountOf(invitee);
				expect(account).toBeDefined();
				const count = (action: string) => audit.filter((entry) => entry.action === action).length;
				expect(count('auth.passkey.add')).toBe(1);
				expect(count('auth.sign_in.passkey')).toBe(2);
				expect(count('auth.sign_in.code')).toBe(0);
			});
		});

		await test.step('the admin sees the invitation as accepted', async () => {
			await page.goto('/admin/invitations');
			await page.getByLabel('Adresse suchen').fill(invitee);
			await page.getByRole('button', { name: 'Filtern' }).click();
			await expect(page.getByRole('row', { name: new RegExp(invitee, 'i') })).toContainText(
				'Angenommen'
			);
		});
	});
});

test.describe('a link', () => {
	test('cannot be used twice, and not by a form that was open while another person used it', async ({
		browser,
		baseURL
	}) => {
		const origin = baseURL ?? '';
		const invitation = await newInvitation();

		await withVisitor(browser, origin, {}, async (late) => {
			await late.goto(invitation.path);
			await expect(heading(late)).toHaveText('Einladung annehmen');

			await withVisitor(browser, origin, {}, async (first) => {
				await accept(first, invitation.path, 'Anna Beispiel');
				// Signed in on the same browser, the link is not shown at all.
				await first.goto(invitation.path);
				await expect(heading(first)).toHaveText('Du bist schon angemeldet');
			});

			// The form of the second person was open while the first used the link.
			await named(late).fill('Bea Beispiel');
			await late.getByRole('button', { name: 'Konto anlegen' }).click();
			await expect(heading(late)).toHaveText('Dieser Link funktioniert nicht');
			await expect(late).toHaveURL(invitation.path);
		});

		await withVisitor(browser, origin, {}, async (second) => {
			await second.goto(invitation.path);
			await expect(heading(second)).toHaveText('Dieser Link funktioniert nicht');
			await expect(named(second)).toHaveCount(0);
		});

		expect(await invitationStatus(invitation.token)).toBe('accepted');
		const { account } = await accountOf(invitation.email);
		expect(account?.name).toBe('Anna Beispiel');
	});

	test('has a link to sign in that is 44 pixels high on a phone, for a link that cannot be used', async ({
		browser,
		baseURL
	}) => {
		const expired = await newInvitation({ expired: true });
		const withdrawn = await newInvitation({ revoked: true });
		await withVisitor(browser, baseURL ?? '', {}, async (visitor) => {
			await visitor.setViewportSize({ width: 360, height: 740 });
			for (const invitation of [expired, withdrawn]) {
				await visitor.goto(invitation.path);
				const link = visitor.getByRole('link', { name: 'Zur Anmeldung' });
				await expect(link).toBeVisible();
				expect((await link.boundingBox())?.height ?? 0, invitation.path).toBeGreaterThanOrEqual(44);
			}
		});
	});

	test('that expired says so, and tells who can send a new one', async ({ browser, baseURL }) => {
		const origin = baseURL ?? '';
		const expired = await newInvitation({ expired: true });
		const running = await newInvitation();

		await withVisitor(browser, origin, {}, async (visitor) => {
			await visitor.goto(expired.path);
			await expect(heading(visitor)).toHaveText('Der Link ist abgelaufen');
			await expect(
				visitor.getByText(
					'Bitte die Person, die dich eingeladen hat, dir einen neuen Link zu schicken.'
				)
			).toBeVisible();
			await expect(named(visitor)).toHaveCount(0);
			await expect(visitor.getByRole('link', { name: 'Zur Anmeldung' })).toHaveAttribute(
				'href',
				'/sign-in'
			);

			// A form that was open when the week ran out gets the same answer in place.
			await visitor.goto(running.path);
			await expect(heading(visitor)).toHaveText('Einladung annehmen');
			await expireInvitation(running.id);
			await named(visitor).fill('Anna Beispiel');
			await visitor.getByRole('button', { name: 'Konto anlegen' }).click();
			await expect(heading(visitor)).toHaveText('Der Link ist abgelaufen');
		});

		expect((await accountOf(expired.email)).account).toBeUndefined();
		expect((await accountOf(running.email)).account).toBeUndefined();
	});

	test('that was withdrawn, used or never issued reads the same, and holds no secret', async ({
		browser,
		baseURL
	}) => {
		const origin = baseURL ?? '';
		const withdrawn = await newInvitation({ revoked: true });
		const used = await newInvitation();
		const never = '/invite/never-issued-never-issued-never-issued-never-issued';

		await withVisitor(browser, origin, {}, async (visitor) => {
			await accept(visitor, used.path, 'Anna Beispiel');
		});

		const words: string[] = [];
		for (const path of [withdrawn.path, used.path, never]) {
			await withVisitor(browser, origin, {}, async (visitor) => {
				await visitor.goto(path);
				await expect(heading(visitor)).toHaveText('Dieser Link funktioniert nicht');
				words.push(await visitor.locator('main').innerText());
				const token = path.split('/').at(-1) ?? '';
				expect(await visitor.content()).not.toContain(token);
			});
		}
		expect(words[1]).toBe(words[0]);
		expect(words[2]).toBe(words[0]);
		expect((await accountOf(withdrawn.email)).account).toBeUndefined();
	});

	test('opened more than ten times from one address is rate limited, for that address only', async ({
		browser,
		baseURL
	}) => {
		const origin = baseURL ?? '';
		const invitation = await newInvitation();
		const address = ownAddress();

		await withVisitor(browser, origin, { address }, async (visitor) => {
			for (let visit = 1; visit <= 10; visit++) {
				const response = await visitor.request.get(invitation.path, {
					headers: { 'x-forwarded-for': address }
				});
				expect(response.status(), `visit ${visit}`).toBe(200);
			}
			await visitor.goto(invitation.path);
			await expect(heading(visitor)).toHaveText('Gerade zu viele Aufrufe');
			await expect(named(visitor)).toHaveCount(0);
		});

		await withVisitor(browser, origin, {}, async (elsewhere) => {
			await elsewhere.goto(invitation.path);
			await expect(heading(elsewhere)).toHaveText('Einladung annehmen');
		});
		expect(await invitationStatus(invitation.token)).toBe('pending');
	});

	test('does not use up an invitation for someone who is signed in already, and offers to sign out first', async ({
		browser,
		baseURL
	}) => {
		const origin = baseURL ?? '';
		const own = await newInvitation();
		const other = await newInvitation();

		await withVisitor(browser, origin, {}, async (visitor) => {
			await accept(visitor, own.path, 'Anna Beispiel');

			await visitor.goto(other.path);
			await expect(heading(visitor)).toHaveText('Du bist schon angemeldet');
			await expect(visitor.getByRole('main')).toContainText('Anna Beispiel');
			await expect(named(visitor)).toHaveCount(0);
			expect(await invitationStatus(other.token)).toBe('pending');

			await visitor.getByRole('button', { name: 'Weiter zu teach' }).click();
			await expect(visitor).toHaveURL('/');

			// Signing out from here leads back to the link, which is still good.
			await visitor.goto(other.path);
			await visitor.getByRole('button', { name: 'Abmelden und Einladung annehmen' }).click();
			await expect(visitor).toHaveURL(other.path);
			await expect(heading(visitor)).toHaveText('Einladung annehmen');
			await expect(accountNav(visitor)).toHaveCount(0);
			expect(await invitationStatus(other.token)).toBe('pending');

			await named(visitor).fill('Cora Beispiel');
			await visitor.getByRole('button', { name: 'Konto anlegen' }).click();
			await expect(heading(visitor)).toHaveText('Willkommen, Cora Beispiel');
		});

		expect((await accountOf(own.email)).account?.name).toBe('Anna Beispiel');
		expect((await accountOf(other.email)).account?.name).toBe('Cora Beispiel');
	});

	test('works without JavaScript, as a form that is posted, and starts the account in UTC', async ({
		browser,
		baseURL
	}) => {
		const invitation = await newInvitation();
		await withVisitor(browser, baseURL ?? '', { javaScript: false }, async (visitor) => {
			await visitor.goto(invitation.path);
			await named(visitor).fill('Anna Beispiel');
			await visitor.getByRole('button', { name: 'Konto anlegen' }).click();
			await expect(visitor).toHaveURL('/welcome');
			await expect(heading(visitor)).toHaveText('Willkommen, Anna Beispiel');
			await visitor.getByRole('button', { name: 'Später' }).click();
			// A form that is sent by the browser alone leaves an empty query behind.
			await expect(visitor).toHaveURL(/^[^?#]*\/\??$/);
			await expect(accountNav(visitor)).toContainText('Anna Beispiel');
		});
		expect((await accountOf(invitation.email)).account).toMatchObject({
			name: 'Anna Beispiel',
			time_zone: 'UTC'
		});
	});

	test('asks again for a name that is empty, and keeps the invitation', async ({
		browser,
		baseURL
	}) => {
		const invitation = await newInvitation();
		await withVisitor(browser, baseURL ?? '', {}, async (visitor) => {
			await visitor.goto(invitation.path);
			await expect(visitor.locator('input[name="timeZone"]')).not.toHaveValue('');
			for (const typed of ['', '   ']) {
				await named(visitor).fill(typed);
				await visitor.getByRole('button', { name: 'Konto anlegen' }).click();
				await expect(visitor.getByRole('alert')).toContainText('Gib deinen Namen ein.');
				await expect(named(visitor)).toBeFocused();
				await expect(named(visitor)).toHaveAttribute('aria-invalid', 'true');
			}
			expect((await accountOf(invitation.email)).account).toBeUndefined();
			expect(await invitationStatus(invitation.token)).toBe('pending');
		});
	});
});

test.describe('putting the passkey off', () => {
	test('leads to the start, and the person signs in with an email code later', async ({
		browser,
		baseURL
	}) => {
		test.setTimeout(90_000);
		const invitation = await newInvitation();
		const email = invitation.email;

		await withVisitor(browser, baseURL ?? '', {}, async (visitor) => {
			await addAuthenticator(visitor);

			// The keyboard alone: the name, Enter, and the way to "Später".
			await visitor.goto(invitation.path);
			await expect(visitor.locator('input[name="timeZone"]')).not.toHaveValue('');
			await tabTo(visitor, named(visitor));
			await visitor.keyboard.type('Bea Beispiel');
			await visitor.keyboard.press('Enter');
			await expect(visitor).toHaveURL('/welcome');
			await expect(visitor.getByRole('button', { name: 'Passkey hinzufügen' })).toBeEnabled();
			await tabTo(visitor, visitor.getByRole('button', { name: 'Später' }));
			await visitor.keyboard.press('Enter');
			await expect(visitor).toHaveURL('/');
			await expect(accountNav(visitor)).toContainText('Bea Beispiel');
			expect((await accountOf(email)).passkeys).toEqual([]);

			// Until there is a passkey the welcome page stays reachable.
			await visitor.goto('/welcome');
			await expect(heading(visitor)).toHaveText('Willkommen, Bea Beispiel');

			await visitor.goto('/');
			await accountNav(visitor).getByRole('button', { name: de.signOut }).click();
			await expect(visitor).toHaveURL('/sign-in');
			await expect(visitor.getByLabel(de.email)).toBeEnabled();
			const code = await requestCodeOnPage(visitor, email);
			await visitor.getByLabel(de.code).fill(code);
			await visitor.getByRole('button', { name: de.submitCode }).click();
			// The sign-in offers the passkey again, once.
			await expect(
				visitor.getByRole('heading', { name: 'Passkey auf diesem Gerät hinzufügen?' })
			).toBeVisible();
			await visitor.getByRole('button', { name: 'Nicht jetzt' }).click();
			await expect(visitor).toHaveURL('/');
			await expect(accountNav(visitor)).toContainText('Bea Beispiel');
		});

		const { audit } = await accountOf(email);
		expect(audit.filter((entry) => entry.action === 'auth.sign_in.code')).toHaveLength(1);
	});

	test('names the passkey as the person typed it, when they did', async ({ browser, baseURL }) => {
		const invitation = await newInvitation();
		await withVisitor(browser, baseURL ?? '', {}, async (visitor) => {
			await addAuthenticator(visitor);
			await accept(visitor, invitation.path, 'Anna Beispiel');
			await visitor.getByLabel('Name des Passkeys (optional)').fill('Arbeitslaptop');
			await visitor.getByRole('button', { name: 'Passkey hinzufügen' }).click();
			await expect(heading(visitor)).toHaveText('Passkey hinzugefügt');
		});
		expect((await accountOf(invitation.email)).passkeys).toEqual(['Arbeitslaptop']);
	});

	test('says calmly when the browser has no passkeys, and leads on', async ({
		browser,
		baseURL
	}) => {
		const invitation = await newInvitation();
		await withVisitor(browser, baseURL ?? '', {}, async (visitor) => {
			await visitor.addInitScript(() => {
				Object.defineProperty(window, 'PublicKeyCredential', { value: undefined });
			});
			await accept(visitor, invitation.path, 'Anna Beispiel');
			await expect(
				visitor.getByText('Dieser Browser kann hier keine Passkeys verwenden.')
			).toBeVisible();
			await expect(visitor.getByText(/Code an, den wir dir per E-Mail schicken/)).toBeVisible();
			await expect(visitor.getByRole('button', { name: 'Passkey hinzufügen' })).toHaveCount(0);
			await visitor.getByRole('button', { name: 'Weiter' }).click();
			await expect(visitor).toHaveURL('/');
		});
	});

	test('says calmly when the prompt is cancelled, and when the server refuses', async ({
		browser,
		baseURL
	}) => {
		const invitation = await newInvitation();
		await withVisitor(browser, baseURL ?? '', {}, async (visitor) => {
			// No authenticator that answers: the browser's prompt fails as if it were dismissed.
			await visitor.addInitScript(() => {
				navigator.credentials.create = () =>
					Promise.reject(new DOMException('dismissed', 'NotAllowedError'));
			});
			await accept(visitor, invitation.path, 'Anna Beispiel');
			await visitor.getByRole('button', { name: 'Passkey hinzufügen' }).click();
			await expect(visitor.getByRole('status')).toContainText('Es wurde kein Passkey angelegt.');
			await expect(heading(visitor)).toHaveText('Willkommen, Anna Beispiel');
			// Nothing is lost: the person can still leave.
			await visitor.getByRole('button', { name: 'Später' }).click();
			await expect(visitor).toHaveURL('/');
		});
		expect((await accountOf(invitation.email)).passkeys).toEqual([]);

		const refused = await newInvitation();
		await withVisitor(browser, baseURL ?? '', {}, async (visitor) => {
			await addAuthenticator(visitor);
			await visitor.route('**/api/auth/passkey/verify-registration', (route) =>
				route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
			);
			await accept(visitor, refused.path, 'Cora Beispiel');
			await visitor.getByRole('button', { name: 'Passkey hinzufügen' }).click();
			await expect(visitor.getByRole('alert')).toContainText(
				'Der Passkey konnte nicht angelegt werden.'
			);
			await expect(visitor.getByRole('button', { name: 'Passkey hinzufügen' })).toBeEnabled();
		});
	});
});

test.describe('in English', () => {
	test('says everything in English, and the account takes the language', async ({
		browser,
		baseURL
	}) => {
		const invitation = await newInvitation();
		await withVisitor(browser, baseURL ?? '', { locale: 'en-GB' }, async (visitor) => {
			await visitor.goto(invitation.path);
			await expect(heading(visitor)).toHaveText('Accept your invitation');
			await expect(visitor.getByLabel('Email address')).toHaveValue(invitation.email);
			await visitor.getByRole('button', { name: 'Create my account' }).click();
			await expect(visitor.getByRole('alert')).toContainText('Enter your name.');
			await visitor.getByLabel('Your name').fill('Grace Hopper');
			await visitor.getByRole('button', { name: 'Create my account' }).click();
			await expect(visitor).toHaveURL('/welcome');
			await expect(heading(visitor)).toHaveText('Welcome, Grace Hopper');
			await expect(visitor.getByText('Your account is ready.')).toBeVisible();
			await visitor.getByRole('button', { name: 'Later' }).click();
			await expect(visitor).toHaveURL('/');
		});
		expect((await accountOf(invitation.email)).account).toMatchObject({
			name: 'Grace Hopper',
			locale: 'en'
		});
	});

	test('shows a link that no longer works in English', async ({ browser, baseURL }) => {
		const expired = await newInvitation({ expired: true });
		await withVisitor(browser, baseURL ?? '', { locale: 'en-GB' }, async (visitor) => {
			await visitor.goto(expired.path);
			await expect(heading(visitor)).toHaveText('This link has expired');
			await expect(
				visitor.getByText('Ask the person who invited you to send you a new link.')
			).toBeVisible();
		});
	});
});

test.describe('the welcome page', () => {
	test('is closed to someone who is not signed in', async ({ request }) => {
		const page = await request.get('/welcome', { maxRedirects: 0 });
		expect(page.status()).toBe(303);
		expect(page.headers().location).toBe('/sign-in?redirectTo=%2Fwelcome');

		const data = await request.get('/welcome', {
			maxRedirects: 0,
			headers: { accept: 'application/json' }
		});
		expect(data.status()).toBe(401);
	});
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 360, height: 740 } });

	for (const colorScheme of ['light', 'dark'] as const) {
		test(`does not scroll sideways, in the ${colorScheme} theme`, async ({ browser, baseURL }) => {
			const origin = baseURL ?? '';
			const overflow = (page: Page) =>
				page.evaluate(
					() => document.documentElement.scrollWidth - document.documentElement.clientWidth
				);
			const valid = await newInvitation();
			const expired = await newInvitation({ expired: true });

			const context = await browser.newContext({
				baseURL: origin,
				locale: 'de-DE',
				colorScheme,
				viewport: { width: 360, height: 740 },
				extraHTTPHeaders: { 'x-forwarded-for': ownAddress() }
			});
			try {
				const page = await context.newPage();
				await addAuthenticator(page);
				await page.goto(expired.path);
				await expect(heading(page)).toHaveText('Der Link ist abgelaufen');
				expect(await overflow(page)).toBe(0);

				await page.goto(valid.path);
				await expect(heading(page)).toHaveText('Einladung annehmen');
				expect(await overflow(page)).toBe(0);
				await page.getByRole('button', { name: 'Konto anlegen' }).click();
				await expect(page.getByRole('alert')).not.toBeEmpty();
				expect(await overflow(page)).toBe(0);

				await named(page).fill('Alexandra Konstantinopoulou-Schmidt');
				await page.getByRole('button', { name: 'Konto anlegen' }).click();
				await expect(page).toHaveURL('/welcome');
				expect(await overflow(page)).toBe(0);
			} finally {
				await context.close();
			}
		});
	}
});
