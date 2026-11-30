import { expect, test, type Locator, type Page } from '@playwright/test';
import { accountButton, openAccountMenu, pickFromMenu, signOutByMenu } from './menu-support.ts';
import { extractCode, waitForMessage } from '@teach/mail/testing';
import {
	addAuthenticator,
	allowAutofill,
	countAudit,
	createAcceptedPerson,
	de,
	isolate,
	newAddress,
	requestCodeOnPage,
	signInWithoutPage,
	suppressAutofill
} from './support.ts';

// Needs the Compose stack: PostgreSQL, Redis and Mailpit must be running. People and
// addresses are new in every test, and every page has a client address of its own.

test.beforeEach(async ({ page }) => {
	await isolate(page);
});

async function openSignIn(page: Page, query = '') {
	await page.goto(`/sign-in${query}`);
	// The controls are disabled until the page is interactive.
	await expect(page.getByLabel(de.email)).toBeEnabled();
}

/** Signs in with the code from the mail. Leaves the page where the sign-in leads. */
async function signInByCode(page: Page, email: string) {
	const code = await requestCodeOnPage(page, email);
	await page.getByLabel(de.code).fill(code);
	await page.getByRole('button', { name: de.submitCode }).click();
}

const offer = { name: 'Passkey auf diesem Gerät hinzufügen?' };

/** Presses Tab until the element has the focus: what a person without a mouse does. */
async function tabTo(page: Page, target: Locator) {
	for (let presses = 0; presses < 12; presses++) {
		await page.keyboard.press('Tab');
		if (await target.evaluate((element) => element === document.activeElement)) return;
	}
	throw new Error('The keyboard did not reach the element in twelve steps');
}

/** Asks for a code without looking for the mail, as for an address that gets none. */
async function requestCodeUnseen(page: Page, email: string) {
	await page.getByLabel(de.email).fill(email);
	await page.getByRole('button', { name: de.sendCode }).click();
	await page.getByLabel(de.code).waitFor();
}

test.describe('the sign-in page', () => {
	test('arms the passkey autofill on the email field when it is interactive', async ({
		page,
		request
	}) => {
		// Before there is JavaScript every control is disabled and the field is marked for the autofill.
		const html = await (await request.get('/sign-in')).text();
		const field = /<input\b[^>]*\bname="email"[^>]*>/.exec(html)?.[0] ?? '';
		expect(field).toContain('autocomplete="username webauthn"');
		expect(field).toContain('disabled');
		// The entries of a closed menu are no controls of the page yet: the buttons that open them are.
		const buttons = (html.match(/<button\b[^>]*>/g) ?? []).filter(
			(button) => !/role="menuitem/.test(button)
		);
		expect(buttons.length).toBeGreaterThanOrEqual(2);
		for (const button of buttons) expect(button, button).toContain('disabled');

		// The page asks the browser for a credential in the background, in conditional mediation.
		await page.addInitScript(() => {
			const calls: { mediation?: string }[] = [];
			(window as unknown as { credentialRequests: typeof calls }).credentialRequests = calls;
			const get = navigator.credentials.get.bind(navigator.credentials);
			navigator.credentials.get = (options) => {
				calls.push({ mediation: options?.mediation });
				return get(options);
			};
		});
		await addAuthenticator(page);
		await openSignIn(page);
		const available = await page.evaluate(() =>
			PublicKeyCredential.isConditionalMediationAvailable()
		);
		test.info().annotations.push({
			type: 'conditional mediation available',
			description: String(available)
		});
		expect(available).toBe(true);
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						(window as unknown as { credentialRequests: { mediation?: string }[] })
							.credentialRequests
				)
			)
			.toContainEqual({ mediation: 'conditional' });
	});

	test('asks for a code and signs in with the keyboard alone', async ({ page }) => {
		const person = await createAcceptedPerson();
		await openSignIn(page);

		// From the top of the page: skip link, name of the app, language, theme, email.
		await tabTo(page, page.getByLabel(de.email));
		await page.keyboard.type(person.email);
		const since = new Date();
		await page.keyboard.press('Enter');
		// The field for the code takes the focus, so the code can be typed at once.
		await expect(page.getByLabel(de.code)).toBeFocused();
		const code = extractCode(await waitForMessage(person.email, { since, subject: /Anmeldecode/ }));
		await page.keyboard.type(code);
		await page.keyboard.press('Enter');

		// The offer of a passkey takes the focus too, and is dismissed with the keyboard.
		await expect(page.getByRole('heading', offer)).toBeFocused();
		await tabTo(page, page.getByRole('button', { name: 'Nicht jetzt' }));
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL('/');
	});

	test('goes through invite, accept, passkey, sign out and sign in with the passkey', async ({
		page
	}) => {
		const person = await createAcceptedPerson({ name: 'Anna Beispiel' });
		await suppressAutofill(page);
		const authenticator = await addAuthenticator(page);

		// Someone who is not signed in is sent here, with the place they wanted.
		await page.goto('/');
		await expect(page).toHaveURL(/\/sign-in\?redirectTo=%2F$/);
		await expect(page.getByLabel(de.email)).toBeEnabled();

		// The first sign-in is by code, and the offer of a passkey follows it.
		await signInByCode(page, person.email);
		await expect(page.getByRole('heading', offer)).toBeFocused();
		await page.getByRole('button', { name: 'Passkey hinzufügen' }).click();
		await expect(page.getByRole('heading', { name: 'Fertig' })).toBeVisible();
		expect(await authenticator.credentials()).toHaveLength(1);
		await page.getByRole('button', { name: 'Weiter' }).click();
		await expect(page).toHaveURL('/');
		await expect(page.getByRole('navigation', { name: 'Konto' })).toContainText('Anna Beispiel');

		// Both mails that say what happened to the account arrived, once.
		await waitForMessage(person.email, { subject: /^Neuer Passkey/ });
		await waitForMessage(person.email, { subject: /mit E-Mail-Code$/ });
		expect(await countAudit('auth.passkey.add', person.id)).toBe(1);
		expect(await countAudit('auth.sign_in.code', person.id)).toBe(1);

		// Sign out ends the session: the start page asks for a sign-in again.
		await signOutByMenu(page);
		await expect(page).toHaveURL('/sign-in');
		await expect(page.getByRole('navigation', { name: 'Konto' })).toHaveCount(0);
		await page.goto('/');
		await expect(page).toHaveURL(/\/sign-in\?redirectTo=%2F$/);
		expect(await countAudit('auth.sign_out', person.id)).toBe(1);

		// The passkey signs in without a code, by the button.
		await expect(page.getByLabel(de.email)).toBeEnabled();
		await page.getByRole('button', { name: de.passkeyButton }).click();
		await expect(page).toHaveURL('/');
		await expect(page.getByRole('navigation', { name: 'Konto' })).toContainText('Anna Beispiel');
		expect(await countAudit('auth.sign_in.passkey', person.id)).toBe(1);
		// No second mail about a code sign-in: a passkey is not announced.
		expect(await countAudit('auth.sign_in.code', person.id)).toBe(1);
	});

	test('signs in by the autofill of the email field, without a click, once there is a passkey', async ({
		page
	}) => {
		const person = await createAcceptedPerson({ name: 'Ada Autofill' });
		await suppressAutofill(page);
		const authenticator = await addAuthenticator(page);
		await openSignIn(page);
		await signInByCode(page, person.email);
		await page.getByRole('button', { name: 'Passkey hinzufügen' }).click();
		await page.getByRole('button', { name: 'Weiter' }).click();
		expect(await authenticator.credentials()).toHaveLength(1);
		await signOutByMenu(page);
		await expect(page).toHaveURL('/sign-in');

		// Now the browser may offer the passkey in the field. The virtual authenticator picks it
		// for the person, so the page is left on its own, for the place that was asked for.
		await allowAutofill(page);
		await page.goto(`/sign-in?redirectTo=${encodeURIComponent('/styleguide')}`);
		await expect(page).toHaveURL('/styleguide');
		await page.goto('/');
		await expect(page.getByRole('navigation', { name: 'Konto' })).toContainText('Ada Autofill');
		expect(await countAudit('auth.sign_in.passkey', person.id)).toBe(1);
	});

	test('offers a passkey once in a browser session, and not again after the next code sign-in', async ({
		page
	}) => {
		const person = await createAcceptedPerson();
		await openSignIn(page);
		await signInByCode(page, person.email);
		await expect(page.getByRole('heading', offer)).toBeVisible();
		await page.getByRole('button', { name: 'Nicht jetzt' }).click();
		await expect(page).toHaveURL('/');

		await signOutByMenu(page);
		await expect(page).toHaveURL('/sign-in');
		await expect(page.getByLabel(de.email)).toBeEnabled();
		await signInByCode(page, person.email);
		await expect(page).toHaveURL('/');
		await expect(page.getByRole('heading', offer)).toHaveCount(0);
	});

	test('says it plainly when the device already has a passkey for the account', async ({
		page
	}) => {
		const person = await createAcceptedPerson();
		await suppressAutofill(page);
		const authenticator = await addAuthenticator(page);
		await openSignIn(page);
		await signInByCode(page, person.email);
		await page.getByRole('button', { name: 'Passkey hinzufügen' }).click();
		await expect(page.getByRole('heading', { name: 'Fertig' })).toBeVisible();
		expect(await authenticator.credentials()).toHaveLength(1);

		// Another sign-in by code in a new session of the browser offers it again.
		await page.getByRole('button', { name: 'Weiter' }).click();
		await signOutByMenu(page);
		await page.evaluate(() => sessionStorage.clear());
		await openSignIn(page);
		await signInByCode(page, person.email);
		await page.getByRole('button', { name: 'Passkey hinzufügen' }).click();
		await expect(page.getByText('Auf diesem Gerät gibt es schon einen Passkey')).toBeVisible();
		expect(await authenticator.credentials()).toHaveLength(1);
	});

	test('answers the same for an address with an account and one without, and mails only the first', async ({
		page
	}) => {
		const person = await createAcceptedPerson();
		const stranger = newAddress('stranger');

		const pageAfterRequest = async (email: string) => {
			await openSignIn(page);
			const since = new Date();
			await page.getByLabel(de.email).fill(email);
			await page.getByRole('button', { name: de.sendCode }).click();
			await page.getByLabel(de.code).waitFor();
			const text = await page.locator('main').innerText();
			return { since, text: text.replaceAll(email, '<address>') };
		};

		const known = await pageAfterRequest(person.email);
		const unknown = await pageAfterRequest(stranger);
		expect(unknown.text).toBe(known.text);
		expect(known.text).toContain('Falls es zu <address> ein Konto gibt');

		await waitForMessage(person.email, { since: known.since, subject: /Anmeldecode/ });
		// Give a mail the time it would need, then look in Mailpit.
		await page.waitForTimeout(1_000);
		await expect(waitForMessage(stranger, { timeoutMs: 300 })).rejects.toThrow('No message');
	});

	test('shows one calm message for a wrong code and offers a new one, and the code works afterwards', async ({
		page
	}) => {
		const person = await createAcceptedPerson();
		await openSignIn(page);
		const code = await requestCodeOnPage(page, person.email);
		const wrong = code === '000000' ? '000001' : '000000';

		await page.getByLabel(de.code).fill(wrong);
		await page.getByRole('button', { name: de.submitCode }).click();
		const alert = page.getByRole('alert');
		await expect(alert).toContainText('Der Code stimmt nicht oder gilt nicht mehr.');
		await expect(alert).toContainText('Du kannst dir einen neuen Code schicken.');
		// The server does not say how many tries are left, and the page does not guess aloud.
		await expect(alert).not.toContainText('Versuche');
		await expect(page.getByRole('button', { name: de.resend })).toBeVisible();
		// The field is empty and has the focus for the next try.
		await expect(page.getByLabel(de.code)).toHaveValue('');
		await expect(page.getByLabel(de.code)).toBeFocused();

		await page.getByLabel(de.code).fill(code);
		await page.getByRole('button', { name: de.submitCode }).click();
		await expect(page.getByRole('heading', offer)).toBeVisible();
	});

	test('offers a new code in place of another try after five wrong tries, the same for both kinds of address', async ({
		page
	}) => {
		const person = await createAcceptedPerson();
		const stranger = newAddress('stranger');

		const exhaust = async (email: string, hasAccount: boolean) => {
			await openSignIn(page);
			let wrong = '000000';
			if (hasAccount) {
				const code = await requestCodeOnPage(page, email);
				if (code === wrong) wrong = '000001';
			} else {
				await requestCodeUnseen(page, email);
			}
			const seen: string[] = [];
			for (let attempt = 1; attempt <= 5; attempt++) {
				await page.getByLabel(de.code).fill(wrong);
				await page.getByRole('button', { name: de.submitCode }).click();
				await expect(page.getByRole('alert')).toContainText(
					attempt < 5
						? 'Der Code stimmt nicht oder gilt nicht mehr.'
						: 'Der Code hat mehrmals nicht gestimmt.'
				);
				seen.push(await page.getByRole('alert').innerText());
			}
			// The first four answers are the same: nothing is counted aloud.
			expect(new Set(seen.slice(0, 4)).size).toBe(1);
			// Nothing more can be tried with this code: a new one takes the place of the sign-in button.
			await expect(page.getByRole('button', { name: de.submitCode })).toHaveCount(0);
			await expect(page.getByRole('button', { name: de.resend })).toHaveAttribute(
				'data-variant',
				'primary'
			);
			await expect(page.getByLabel(de.code)).toHaveAttribute('readonly', '');
			return seen;
		};

		const known = await exhaust(person.email, true);
		// An address without an account gets no mail; the page does not need one to count.
		const unknown = await exhaust(stranger, false);
		expect(unknown).toEqual(known);
	});

	test('asks for a new code with the resend button, and can try again', async ({ page }) => {
		const person = await createAcceptedPerson();
		await openSignIn(page);
		const first = await requestCodeOnPage(page, person.email);
		const wrong = first === '000000' ? '000001' : '000000';
		await page.getByLabel(de.code).fill(wrong);
		await page.getByRole('button', { name: de.submitCode }).click();
		await expect(page.getByRole('alert')).toContainText(
			'Der Code stimmt nicht oder gilt nicht mehr.'
		);

		const since = new Date();
		await page.getByRole('button', { name: de.resend }).click();
		await expect(page.getByRole('status')).toContainText(
			`Falls es zu ${person.email} ein Konto gibt, haben wir einen neuen Code geschickt.`
		);
		const second = /^(\d{6})$/m.exec(
			(await waitForMessage(person.email, { since, subject: /Anmeldecode/ })).text
		)?.[1];
		expect(second).toMatch(/^\d{6}$/);
		await page.getByLabel(de.code).fill(second ?? '');
		await page.getByRole('button', { name: de.submitCode }).click();
		await expect(page.getByRole('heading', offer)).toBeVisible();
	});

	test('shows a rate limit as a calm message that says when to try again', async ({ page }) => {
		await openSignIn(page);
		const email = newAddress('limited');
		await page.getByLabel(de.email).fill(email);
		await page.getByRole('button', { name: de.sendCode }).click();
		await page.getByLabel(de.code).waitFor();

		// Three codes in fifteen minutes for one address: the request and two more.
		for (let again = 0; again < 2; again++) {
			await page.getByRole('button', { name: de.resend }).click();
			await expect(page.getByRole('status')).toContainText('neuen Code geschickt');
		}
		await page.getByRole('button', { name: de.resend }).click();
		await expect(page.getByRole('alert')).toContainText(
			'Das waren zu viele Versuche. Versuche es in etwa 15 Minuten noch einmal.'
		);
		// The person can still go back and use another address.
		await page.getByRole('button', { name: 'Andere Adresse verwenden' }).click();
		await expect(page.getByLabel(de.email)).toBeEnabled();
	});

	test('checks the address before it asks the server', async ({ page }) => {
		await openSignIn(page);
		await page.getByRole('button', { name: de.sendCode }).click();
		await expect(page.getByRole('alert')).toContainText('Gib deine E-Mail-Adresse ein.');
		await page.getByLabel(de.email).fill('no at sign');
		await page.getByRole('button', { name: de.sendCode }).click();
		await expect(page.getByRole('alert')).toContainText(
			'Das sieht nicht nach einer E-Mail-Adresse aus.'
		);
	});

	test.describe('where it leads', () => {
		test('to the place that was asked for', async ({ page }) => {
			const person = await createAcceptedPerson();
			await openSignIn(page, `?redirectTo=${encodeURIComponent('/styleguide?x=1')}`);
			await signInByCode(page, person.email);
			await page.getByRole('button', { name: 'Nicht jetzt' }).click();
			await expect(page).toHaveURL('/styleguide?x=1');
		});

		for (const target of [
			'https://evil.example/',
			'//evil.example',
			'/\\evil.example',
			'javascript:alert(1)',
			'/sign-in'
		]) {
			test(`and to the start for ${JSON.stringify(target)}`, async ({ page }) => {
				const person = await createAcceptedPerson();
				await openSignIn(page, `?redirectTo=${encodeURIComponent(target)}`);
				await signInByCode(page, person.email);
				await page.getByRole('button', { name: 'Nicht jetzt' }).click();
				await expect(page).toHaveURL('/');
			});
		}

		test('and sends on someone who is signed in already', async ({ page, baseURL }) => {
			const person = await createAcceptedPerson();
			await signInWithoutPage(page, baseURL ?? '', person.email);
			await page.goto('/sign-in');
			await expect(page).toHaveURL('/');
			await page.goto(`/sign-in?redirectTo=${encodeURIComponent('/styleguide')}`);
			await expect(page).toHaveURL('/styleguide');
			await page.goto(`/sign-in?redirectTo=${encodeURIComponent('https://evil.example/')}`);
			await expect(page).toHaveURL('/');
		});
	});
});

test.describe('the header', () => {
	test('has only the switches for someone who is not signed in', async ({ page }) => {
		await openSignIn(page);
		await expect(page.getByRole('button', { name: /^Sprache/ })).toBeVisible();
		await expect(page.getByRole('button', { name: /^Farbschema/ })).toBeVisible();
		await expect(page.getByRole('navigation', { name: 'Konto' })).toHaveCount(0);
		await expect(page.getByRole('button', { name: de.signOut })).toHaveCount(0);
	});

	test('shows a member their name, the settings and the way out, and no admin link', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await signInWithoutPage(page, baseURL ?? '', person.email);
		await page.goto('/');
		await expect(accountButton(page)).toContainText('Mia Member');
		const menu = await openAccountMenu(page);
		await expect(menu.getByRole('menuitem', { name: 'Profil' })).toHaveAttribute(
			'href',
			'/settings/profile'
		);
		await expect(menu.getByRole('menuitem', { name: 'Einstellungen' })).toHaveAttribute(
			'href',
			'/settings'
		);
		await expect(menu.getByRole('menuitem', { name: 'Verwaltung' })).toHaveCount(0);
		await expect(menu.getByRole('menuitem', { name: de.signOut })).toBeVisible();
		// The switches are there as well.
		await expect(page.getByRole('button', { name: /^Sprache/ })).toBeVisible();
	});

	test('shows an admin the way to the admin area', async ({ page, baseURL }) => {
		const person = await createAcceptedPerson({ role: 'admin' });
		await signInWithoutPage(page, baseURL ?? '', person.email);
		await page.goto('/');
		// Without a name the address stands in for it.
		await expect(accountButton(page)).toContainText(person.email);
		const menu = await openAccountMenu(page);
		await expect(menu.getByRole('menuitem', { name: 'Verwaltung' })).toHaveAttribute(
			'href',
			'/admin'
		);
	});

	test('keeps the language and the theme on the sign-in page, before anyone is signed in', async ({
		page
	}) => {
		await openSignIn(page);
		await pickFromMenu(page, 'Sprache', 'English');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in');
		await pickFromMenu(page, 'Colour scheme', 'Dark');
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
	});
});

test.describe('signing out', () => {
	test('works without JavaScript, because it is a form', async ({ browser, baseURL }) => {
		const context = await browser.newContext({
			javaScriptEnabled: false,
			baseURL,
			locale: 'de-DE'
		});
		const page = await context.newPage();
		await isolate(page);
		const person = await createAcceptedPerson();
		await signInWithoutPage(page, baseURL ?? '', person.email);
		await page.goto('/');
		// The menu needs JavaScript; without it the way out is a button of the header.
		await page.getByRole('button', { name: de.signOut }).click();
		await expect(page).toHaveURL('/sign-in');
		await page.goto('/');
		await expect(page).toHaveURL(/\/sign-in\?redirectTo=%2F$/);
		await context.close();
	});

	test('is refused for a form that another site posts, and the session stays', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson();
		await signInWithoutPage(page, baseURL ?? '', person.email);
		const refused = await page.request.post('/sign-out', {
			headers: { origin: 'https://evil.example', accept: 'text/html' },
			form: {}
		});
		expect(refused.status()).toBe(403);
		await page.goto('/');
		await expect(page.getByRole('navigation', { name: 'Konto' })).toBeVisible();
		expect(await countAudit('auth.sign_out', person.id)).toBe(0);
	});

	test('is not a link: opening the address does nothing but lead to the start', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson();
		await signInWithoutPage(page, baseURL ?? '', person.email);
		await page.goto('/sign-out');
		await expect(page).toHaveURL('/');
		await expect(page.getByRole('navigation', { name: 'Konto' })).toBeVisible();
	});

	test('sends someone who is not signed in to the sign-in page', async ({ request, baseURL }) => {
		const response = await request.post('/sign-out', {
			headers: { origin: baseURL ?? '', accept: 'text/html' },
			form: {},
			maxRedirects: 0
		});
		expect(response.status()).toBe(303);
		expect(response.headers().location).toBe('/sign-in');
	});
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 360, height: 740 } });

	for (const colorScheme of ['light', 'dark'] as const) {
		test(`does not scroll sideways, signed out or in, in the ${colorScheme} theme`, async ({
			page,
			baseURL
		}) => {
			await page.emulateMedia({ colorScheme });
			const overflow = () =>
				page.evaluate(
					() => document.documentElement.scrollWidth - document.documentElement.clientWidth
				);

			await openSignIn(page);
			expect(await overflow()).toBe(0);
			await page.getByLabel(de.email).fill(newAddress('phone'));
			await page.getByRole('button', { name: de.sendCode }).click();
			await page.getByLabel(de.code).waitFor();
			expect(await overflow()).toBe(0);

			const person = await createAcceptedPerson({
				role: 'admin',
				name: 'Alexandra Konstantinopoulou-Schmidt'
			});
			await signInWithoutPage(page, baseURL ?? '', person.email);
			await page.goto('/');
			await expect(page.getByRole('navigation', { name: 'Konto' })).toBeVisible();
			expect(await overflow()).toBe(0);
		});
	}
});

test.describe('in English', () => {
	test.use({ locale: 'en-GB' });

	test('says the same in English', async ({ page }) => {
		// The mail follows the language of the account, not of the browser.
		const person = await createAcceptedPerson({ locale: 'en' });
		await page.goto('/sign-in');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in');
		await expect(page.getByLabel('Email address')).toBeEnabled();

		const since = new Date();
		await page.getByLabel('Email address').fill(person.email);
		await page.getByRole('button', { name: 'Email me a code' }).click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Enter your code');
		await expect(page.getByText(`If there is an account for ${person.email}`)).toBeVisible();
		const message = await waitForMessage(person.email, { since, subject: /sign-in code/i });
		const code = /^(\d{6})$/m.exec(message.text)?.[1] ?? '';
		expect(message.locale).toBe('en');

		const wrong = code === '000000' ? '000001' : '000000';
		await page.getByLabel('Six-digit code').fill(wrong);
		await page.getByRole('button', { name: 'Sign in' }).click();
		await expect(page.getByRole('alert')).toContainText(
			'That code is not right, or it is no longer valid.'
		);
		await expect(page.getByRole('alert')).toContainText('You can send yourself a new one.');

		await page.getByLabel('Six-digit code').fill(code);
		await page.getByRole('button', { name: 'Sign in' }).click();
		await expect(
			page.getByRole('heading', { name: 'Add a passkey on this device?' })
		).toBeVisible();
		await page.getByRole('button', { name: 'Not now' }).click();
		await expect(page).toHaveURL('/');
		await expect(page.getByRole('navigation', { name: 'Account' })).toBeVisible();
		await expect(accountButton(page)).toBeVisible();
	});
});
