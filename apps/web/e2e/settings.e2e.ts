import { expect, test, type Locator, type Page } from '@playwright/test';
import { extractCode, waitForMessage } from '@teach/mail/testing';
import { countAudit, createAcceptedPerson, de, isolate, signInWithoutPage } from './support.ts';

// Needs the Compose stack: PostgreSQL, Redis and Mailpit must be running. People and
// addresses are new in every test, and every page has a client address of its own.

test.beforeEach(async ({ page }) => {
	await isolate(page);
});

/** The settings page of a person who just signed in, by the link in the header. */
async function openSettings(page: Page, baseURL: string | undefined, email: string) {
	await signInWithoutPage(page, baseURL ?? '', email);
	await page.goto('/');
	await page
		.getByRole('navigation', { name: 'Konto' })
		.getByRole('link', { name: 'Einstellungen' })
		.click();
	await expect(page).toHaveURL('/settings/profile');
	await expect(page.getByLabel('Anzeigename')).toBeEnabled();
}

const header = (page: Page): Locator => page.locator('header');

test.describe('the profile', () => {
	test('is reached from the header, with the sections in a navigation', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await openSettings(page, baseURL, person.email);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Einstellungen');
		const sections = page.getByRole('navigation', { name: 'Bereiche der Einstellungen' });
		await expect(sections.getByRole('link', { name: 'Profil' })).toHaveAttribute(
			'aria-current',
			'page'
		);
		// The address is shown and cannot be edited; the sentence says who can change it.
		const email = page.getByLabel('E-Mail-Adresse');
		await expect(email).toHaveValue(person.email);
		await expect(email).toHaveJSProperty('readOnly', true);
		await expect(page.getByText('Nur Admins können diese Adresse ändern')).toBeVisible();
	});

	test('opens from the bare address of the settings', async ({ page, baseURL }) => {
		const person = await createAcceptedPerson();
		await signInWithoutPage(page, baseURL ?? '', person.email);
		await page.goto('/settings');
		await expect(page).toHaveURL('/settings/profile');
	});

	test('changes the name and the time zone, and keeps them after a reload', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await openSettings(page, baseURL, person.email);

		await page.getByLabel('Anzeigename').fill('  Ada Lovelace ');
		await page.getByLabel('Zeitzone', { exact: true }).fill('Europe/Berlin');
		await page.getByRole('button', { name: 'Speichern' }).click();
		await expect(page.getByRole('status').filter({ hasText: 'Gespeichert.' })).toBeVisible();

		await page.reload();
		await expect(page.getByLabel('Anzeigename')).toHaveValue('Ada Lovelace');
		await expect(page.getByLabel('Zeitzone', { exact: true })).toHaveValue('Europe/Berlin');
		// The header shows the new name, and the log says which fields changed.
		await expect(page.getByRole('navigation', { name: 'Konto' })).toContainText('Ada Lovelace');
		expect(await countAudit('profile.update', person.id)).toBe(1);
	});

	test('fills in the time zone of the device with a button', async ({ browser, baseURL }) => {
		const context = await browser.newContext({
			baseURL,
			locale: 'de-DE',
			timezoneId: 'Asia/Tokyo'
		});
		const page = await context.newPage();
		await isolate(page);
		const person = await createAcceptedPerson();
		await openSettings(page, baseURL, person.email);
		await expect(page.getByLabel('Zeitzone', { exact: true })).toHaveValue('UTC');
		await page.getByRole('button', { name: 'Zeitzone dieses Geräts verwenden' }).click();
		await expect(page.getByLabel('Zeitzone', { exact: true })).toHaveValue('Asia/Tokyo');
		await page.getByRole('button', { name: 'Speichern' }).click();
		await expect(page.getByRole('status').filter({ hasText: 'Gespeichert.' })).toBeVisible();
		await page.reload();
		await expect(page.getByLabel('Zeitzone', { exact: true })).toHaveValue('Asia/Tokyo');
		await context.close();
	});

	test('offers the zones for searching, and takes a name in any case', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson();
		await openSettings(page, baseURL, person.email);
		const zones = await page
			.locator('datalist#time-zones option')
			.evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
		expect(zones).toContain('Europe/Berlin');
		expect(zones).toContain('America/New_York');
		expect(zones).toContain('UTC');
		await page.getByLabel('Zeitzone', { exact: true }).fill('asia/kolkata');
		await page.getByRole('button', { name: 'Speichern' }).click();
		await expect(page.getByRole('status').filter({ hasText: 'Gespeichert.' })).toBeVisible();
		await expect(page.getByLabel('Zeitzone', { exact: true })).toHaveValue(
			/^Asia\/(Kolkata|Calcutta)$/
		);
	});

	test('says what is wrong and keeps what was typed', async ({ page, baseURL }) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await openSettings(page, baseURL, person.email);

		await page.getByLabel('Anzeigename').fill('a'.repeat(61));
		await page.getByRole('button', { name: 'Speichern' }).click();
		await expect(page.getByRole('alert')).toContainText('Der Name braucht 1 bis 60 Zeichen');
		await expect(page.getByLabel('Anzeigename')).toHaveValue('a'.repeat(61));
		await expect(page.getByLabel('Anzeigename')).toHaveAttribute('aria-invalid', 'true');

		await page.getByLabel('Anzeigename').fill('Mia Member');
		await page.getByLabel('Zeitzone', { exact: true }).fill('Mars/Base');
		await page.getByRole('button', { name: 'Speichern' }).click();
		await expect(page.getByRole('alert')).toContainText('Diese Zeitzone kennen wir nicht');
		await expect(page.getByLabel('Zeitzone', { exact: true })).toHaveValue('Mars/Base');
		expect(await countAudit('profile.update', person.id)).toBe(0);
	});

	test('is filled in with the keyboard alone', async ({ page, baseURL }) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await openSettings(page, baseURL, person.email);
		await page.getByLabel('Anzeigename').focus();
		await page.keyboard.press('ControlOrMeta+A');
		await page.keyboard.type('Keyboard Kim');
		await page.keyboard.press('Enter');
		await expect(page.getByRole('status').filter({ hasText: 'Gespeichert.' })).toBeVisible();
		await page.reload();
		await expect(page.getByLabel('Anzeigename')).toHaveValue('Keyboard Kim');
	});

	test('saves without JavaScript, because it is a form', async ({ browser, baseURL }) => {
		const context = await browser.newContext({
			javaScriptEnabled: false,
			baseURL,
			locale: 'de-DE'
		});
		const page = await context.newPage();
		await isolate(page);
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await signInWithoutPage(page, baseURL ?? '', person.email);
		await page.goto('/settings/profile');
		await page.getByLabel('Anzeigename').fill('Plain Pat');
		await page.getByRole('button', { name: 'Speichern' }).click();
		await expect(page.getByRole('status').filter({ hasText: 'Gespeichert.' })).toBeVisible();
		await expect(page.getByLabel('Anzeigename')).toHaveValue('Plain Pat');
		await context.close();
	});
});

test.describe('the language of a signed-in person', () => {
	test('switches the page at once, and the account keeps it after signing out and in', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await openSettings(page, baseURL, person.email);

		await page.getByLabel('Sprache des Kontos').selectOption('en');
		await page.getByRole('button', { name: 'Speichern' }).click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
		await expect(page.getByLabel('Account language')).toHaveValue('en');
		await expect(header(page).getByLabel('Language')).toHaveValue('en');

		// Signed out, the page keeps the language that was chosen last.
		await page
			.getByRole('navigation', { name: 'Account' })
			.getByRole('button', { name: 'Sign out' })
			.click();
		await expect(page).toHaveURL('/sign-in');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in');

		// A browser that has never seen the site, with German as its language, still gets
		// English once the person is signed in: the language is the account's.
		await page.context().clearCookies();
		await page.goto('/sign-in');
		await page.getByLabel('Sprache').selectOption('de');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Anmelden');
		const since = new Date();
		await page.getByLabel(de.email).fill(person.email);
		await page.getByRole('button', { name: de.sendCode }).click();
		await page.getByLabel(de.code).waitFor();
		const code = extractCode(
			await waitForMessage(person.email, { since, subject: /Anmeldecode|sign-in code/i })
		);
		await page.getByLabel(de.code).fill(code);
		await page.getByRole('button', { name: de.submitCode }).click();
		await page.getByRole('button', { name: 'Nicht jetzt' }).click();
		await expect(page.getByRole('navigation', { name: 'Account' })).toBeVisible();
		await page.goto('/settings/profile');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
		await expect(page.getByLabel('Account language')).toHaveValue('en');
	});

	test('is changed by the switch in the header, which stores it on the account', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await openSettings(page, baseURL, person.email);
		await expect(page.getByLabel('Sprache des Kontos')).toHaveValue('de');

		await header(page).getByLabel('Sprache').selectOption('en');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
		await expect(page.getByLabel('Account language')).toHaveValue('en');

		// A page that is opened later is in the language of the account, whatever the cookie says.
		await page.context().clearCookies();
		await signInWithoutPage(page, baseURL ?? '', person.email);
		await page.goto('/settings/profile');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
		expect(await countAudit('profile.update', person.id)).toBe(1);

		await header(page).getByLabel('Language').selectOption('de');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Einstellungen');
		await expect(page.getByLabel('Sprache des Kontos')).toHaveValue('de');
	});

	test('cannot be set for the page by a cookie: the account wins', async ({ page, baseURL }) => {
		const person = await createAcceptedPerson({ locale: 'en' });
		await signInWithoutPage(page, baseURL ?? '', person.email);
		await page
			.context()
			.addCookies([{ name: 'PARAGLIDE_LOCALE', value: 'de', url: baseURL ?? '' }]);
		await page.goto('/settings/profile');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
	});

	test('leaves the language of someone who is not signed in to the cookie', async ({ page }) => {
		await page.goto('/sign-in');
		await expect(page.getByLabel(de.email)).toBeEnabled();
		await page.getByLabel('Sprache').selectOption('en');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in');
		await page.getByLabel('Language').selectOption('de');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Anmelden');
	});
});

test.describe('who may reach the settings', () => {
	test('sends someone who is not signed in to the sign-in page, with the way back', async ({
		page
	}) => {
		await page.goto('/settings/profile');
		await expect(page).toHaveURL(/\/sign-in\?redirectTo=%2Fsettings%2Fprofile$/);
		await page.goto('/settings');
		await expect(page).toHaveURL(/\/sign-in\?redirectTo=%2Fsettings$/);
	});

	test('refuses the endpoints to someone who is not signed in', async ({ request, baseURL }) => {
		const language = await request.post('/settings/language', {
			headers: { origin: baseURL ?? '', accept: 'application/json' },
			data: { locale: 'en' }
		});
		expect(language.status()).toBe(401);
		const form = await request.post('/settings/profile', {
			headers: { origin: baseURL ?? '', accept: 'text/html' },
			form: { name: 'Eve', locale: 'en', timeZone: 'UTC' },
			maxRedirects: 0
		});
		expect(form.status()).toBe(303);
		expect(form.headers().location).toBe('/sign-in');
	});

	test('refuses a language request that is not JSON, and one that another site sends', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson();
		await signInWithoutPage(page, baseURL ?? '', person.email);
		const asForm = await page.request.post('/settings/language', {
			headers: { origin: baseURL ?? '' },
			form: { locale: 'en' }
		});
		expect(asForm.status()).toBe(415);
		const elsewhere = await page.request.post('/settings/language', {
			headers: { origin: 'https://evil.example' },
			form: { locale: 'en' }
		});
		expect(elsewhere.status()).toBe(403);
		const wrong = await page.request.post('/settings/language', {
			headers: { origin: baseURL ?? '' },
			data: { locale: 'fr' }
		});
		expect(wrong.status()).toBe(400);
		await page.goto('/settings/profile');
		await expect(page.getByLabel('Sprache des Kontos')).toHaveValue('de');
	});

	test('changes only the account of the person who is signed in', async ({ browser, baseURL }) => {
		const first = await createAcceptedPerson({ name: 'First Person' });
		const second = await createAcceptedPerson({ name: 'Second Person' });
		const contextA = await browser.newContext({ baseURL, locale: 'de-DE' });
		const pageA = await contextA.newPage();
		await isolate(pageA);
		const contextB = await browser.newContext({ baseURL, locale: 'de-DE' });
		const pageB = await contextB.newPage();
		await isolate(pageB);
		await signInWithoutPage(pageA, baseURL ?? '', first.email);
		await signInWithoutPage(pageB, baseURL ?? '', second.email);

		await pageA.goto('/settings/profile');
		await pageA.getByLabel('Anzeigename').fill('Changed By First');
		await pageA.getByRole('button', { name: 'Speichern' }).click();
		await expect(pageA.getByRole('status').filter({ hasText: 'Gespeichert.' })).toBeVisible();

		await pageB.goto('/settings/profile');
		await expect(pageB.getByLabel('Anzeigename')).toHaveValue('Second Person');
		expect(await countAudit('profile.update', second.id)).toBe(0);
		expect(await countAudit('profile.update', first.id)).toBe(1);
		await contextA.close();
		await contextB.close();
	});
});

test.describe('the step-up endpoints', () => {
	const paths = ['/step-up/passkey/options', '/step-up/passkey/verify', '/step-up/code'];

	test('refuse someone who is not signed in', async ({ request, baseURL }) => {
		for (const path of paths) {
			const response = await request.post(path, {
				headers: { origin: baseURL ?? '', accept: 'application/json' },
				data: { code: '123456' }
			});
			expect(response.status(), path).toBe(401);
		}
	});

	test('take JSON from this site only', async ({ page, baseURL }) => {
		const person = await createAcceptedPerson();
		await signInWithoutPage(page, baseURL ?? '', person.email);
		for (const path of paths) {
			const asForm = await page.request.post(path, {
				headers: { origin: baseURL ?? '' },
				form: { code: '123456' }
			});
			// The endpoint that asks for a challenge takes no body, so there is nothing to refuse.
			expect(asForm.status(), path).toBe(path.endsWith('/options') ? 409 : 415);
			const elsewhere = await page.request.post(path, {
				headers: { origin: 'https://evil.example' },
				form: { code: '123456' }
			});
			expect(elsewhere.status(), path).toBe(403);
		}
		const noPasskey = await page.request.post('/step-up/passkey/options', {
			headers: { origin: baseURL ?? '' },
			data: {}
		});
		expect(noPasskey.status()).toBe(409);
		expect(await noPasskey.json()).toEqual({ code: 'no_passkey' });
	});

	test('confirm a session with the code from the mail, once, and leave the session as it is', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson();
		await signInWithoutPage(page, baseURL ?? '', person.email);
		const headers = { origin: baseURL ?? '' };
		const before = (await (await page.request.get('/api/auth/get-session')).json()) as {
			session: { id: string };
		};

		const since = new Date();
		const asked = await page.request.post('/api/auth/email-otp/send-verification-otp', {
			headers,
			data: { email: person.email, type: 'sign-in' }
		});
		expect(asked.ok()).toBe(true);
		const code = extractCode(
			await waitForMessage(person.email, { since, subject: /Anmeldecode|sign-in code/i })
		);

		const wrong = code === '000000' ? '000001' : '000000';
		const refused = await page.request.post('/step-up/code', { headers, data: { code: wrong } });
		expect(refused.status()).toBe(400);
		expect(await refused.json()).toEqual({ code: 'wrong_code' });

		const confirmed = await page.request.post('/step-up/code', { headers, data: { code } });
		expect(confirmed.status()).toBe(200);
		expect(await confirmed.json()).toEqual({ ok: true });
		const again = await page.request.post('/step-up/code', { headers, data: { code } });
		expect(again.status()).toBe(400);

		// The same session, with no new cookie.
		expect(confirmed.headers()['set-cookie']).toBeUndefined();
		const after = (await (await page.request.get('/api/auth/get-session')).json()) as {
			session: { id: string };
		};
		expect(after.session.id).toBe(before.session.id);
		expect(await countAudit('auth.step_up.success', person.id)).toBe(1);
		expect(await countAudit('auth.step_up.failure', person.id)).toBe(2);
	});
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 360, height: 740 } });

	for (const colorScheme of ['light', 'dark'] as const) {
		test(`does not scroll sideways and has targets of 44 pixels, in the ${colorScheme} theme`, async ({
			page,
			baseURL
		}) => {
			await page.emulateMedia({ colorScheme });
			const person = await createAcceptedPerson({ name: 'Alexandra Konstantinopoulou-Schmidt' });
			await openSettings(page, baseURL, person.email);
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			);
			expect(overflow).toBe(0);
			for (const control of [
				page.getByLabel('Anzeigename'),
				page.getByLabel('Sprache des Kontos'),
				page.getByLabel('Zeitzone', { exact: true }),
				page.getByRole('button', { name: 'Speichern' }),
				page.getByRole('button', { name: 'Zeitzone dieses Geräts verwenden' }),
				page.getByRole('link', { name: 'Profil' })
			]) {
				const box = await control.boundingBox();
				expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
			}
		});
	}
});

test.describe('in English', () => {
	test.use({ locale: 'en-GB' });

	test('says the same in English', async ({ page, baseURL }) => {
		const person = await createAcceptedPerson({ locale: 'en', name: 'Mia Member' });
		await signInWithoutPage(page, baseURL ?? '', person.email);
		await page.goto('/');
		await page
			.getByRole('navigation', { name: 'Account' })
			.getByRole('link', { name: 'Settings' })
			.click();
		await expect(page).toHaveURL('/settings/profile');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
		await expect(page.getByLabel('Display name')).toHaveValue('Mia Member');
		await expect(page.getByText('Only an admin can change this address')).toBeVisible();
		await page.getByLabel('Display name').fill('x'.repeat(61));
		await page.getByRole('button', { name: 'Save' }).click();
		await expect(page.getByRole('alert')).toContainText('The name needs 1 to 60 characters');
	});
});
