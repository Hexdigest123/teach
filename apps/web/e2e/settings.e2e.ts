import {
	expect,
	test,
	type Browser,
	type BrowserContext,
	type Locator,
	type Page
} from '@playwright/test';
import {
	accountButton,
	chooseOption,
	languageIs,
	openAccountMenu,
	pickFromMenu,
	signOutByMenu
} from './menu-support.ts';
import { extractCode, waitForMessage } from '@teach/mail/testing';
import { ageSession, insertPasskeys, passkeyIdsOf, smallTargets } from './settings-support.ts';
import {
	addAuthenticator,
	countAudit,
	createAcceptedPerson,
	de,
	isolate,
	requestCodeOnPage,
	signInWithoutPage
} from './support.ts';

// Needs the Compose stack: PostgreSQL, Redis and Mailpit must be running. People and
// addresses are new in every test, and every page has a client address of its own.

test.beforeEach(async ({ page }) => {
	await isolate(page);
});

/** The settings page of a person who just signed in, by the link in the header. */
async function openSettings(page: Page, baseURL: string | undefined, email: string) {
	await signInWithoutPage(page, baseURL ?? '', email);
	await page.goto('/');
	const menu = await openAccountMenu(page);
	await menu.getByRole('menuitem', { name: 'Einstellungen' }).click();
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
			.locator('datalist option')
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

		await chooseOption(page, 'Sprache des Kontos', 'English');
		await page.getByRole('button', { name: 'Speichern' }).click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
		await expect(page.getByRole('combobox', { name: 'Account language' })).toHaveText('English');
		await expect(languageIs(header(page), 'English')).toBeVisible();

		// Signed out, the page keeps the language that was chosen last.
		await signOutByMenu(page);
		await expect(page).toHaveURL('/sign-in');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in');

		// A browser that has never seen the site, with German as its language, still gets
		// English once the person is signed in: the language is the account's.
		await page.context().clearCookies();
		await page.goto('/sign-in');
		await pickFromMenu(page, 'Sprache', 'Deutsch');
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
		await expect(accountButton(page)).toBeVisible();
		await page.goto('/settings/profile');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
		await expect(page.getByRole('combobox', { name: 'Account language' })).toHaveText('English');
	});

	test('is changed by the switch in the header, which stores it on the account', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await openSettings(page, baseURL, person.email);
		await expect(page.getByRole('combobox', { name: 'Sprache des Kontos' })).toHaveText('Deutsch');

		await pickFromMenu(header(page), 'Sprache', 'English');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
		await expect(page.getByRole('combobox', { name: 'Account language' })).toHaveText('English');

		// A page that is opened later is in the language of the account, whatever the cookie says.
		await page.context().clearCookies();
		await signInWithoutPage(page, baseURL ?? '', person.email);
		await page.goto('/settings/profile');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
		expect(await countAudit('profile.update', person.id)).toBe(1);

		await pickFromMenu(header(page), 'Language', 'Deutsch');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Einstellungen');
		await expect(page.getByRole('combobox', { name: 'Sprache des Kontos' })).toHaveText('Deutsch');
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
		await pickFromMenu(page, 'Sprache', 'English');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in');
		await pickFromMenu(page, 'Language', 'Deutsch');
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
		await expect(page.getByRole('combobox', { name: 'Sprache des Kontos' })).toHaveText('Deutsch');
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

test.describe('the passkeys', () => {
	const passkeyButton = { name: 'Passkey hinzufügen', exact: true };
	const removeTitle = { name: 'Passkey entfernen?' };
	const stepUpTitle = { name: 'Bestätige, dass du es bist' };

	/** The passkeys page of a person who just signed in, ready to be used. */
	async function openPasskeys(page: Page, baseURL: string | undefined, email: string) {
		await signInWithoutPage(page, baseURL ?? '', email);
		await page.goto('/settings/passkeys');
		await expect(page.getByRole('button', passkeyButton)).toBeEnabled();
	}

	/** Adds a passkey on this device, with the name, and waits until the list shows it. */
	async function addPasskey(page: Page, name: string) {
		await page.getByLabel('Name (optional)').fill(name);
		await page.getByRole('button', passkeyButton).click();
		await expect(page.getByRole('status').filter({ hasText: 'Passkey hinzugefügt' })).toBeVisible();
		await expect(page.getByRole('list', { name: 'Deine Passkeys' })).toContainText(name);
	}

	/** Opens the confirmation for the passkey and presses the button that removes it. */
	async function removePasskey(page: Page, name: string) {
		await page.getByRole('button', { name: `${name} entfernen` }).click();
		const dialog = page.getByRole('dialog', removeTitle);
		await expect(dialog).toBeVisible();
		return dialog;
	}

	test('shows what to do when there is none, and adds a passkey with a name', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		const authenticator = await addAuthenticator(page);
		await openPasskeys(page, baseURL, person.email);

		// The empty state says what belongs here and what the person can do about it.
		await expect(page.getByRole('heading', { name: 'Noch kein Passkey' })).toBeVisible();
		await expect(page.getByRole('list', { name: 'Deine Passkeys' })).toHaveCount(0);

		const since = new Date();
		await addPasskey(page, 'Arbeitslaptop');
		expect(await authenticator.credentials()).toHaveLength(1);
		await expect(page.getByRole('heading', { name: 'Noch kein Passkey' })).toHaveCount(0);
		const row = page.getByRole('listitem').filter({ hasText: 'Arbeitslaptop' });
		await expect(row).toContainText('Hinzugefügt am');
		await expect(row).toContainText(/Ein Gerät|Mehrere Geräte/);
		// The mail about the new passkey arrived, and the log has the entry the hook writes.
		await waitForMessage(person.email, { since, subject: /^Neuer Passkey/ });
		expect(await countAudit('auth.passkey.add', person.id)).toBe(1);
		// A second try on the same device says that it has one already.
		await page.getByRole('button', passkeyButton).click();
		await expect(page.getByText('Auf diesem Gerät gibt es schon einen Passkey')).toBeVisible();
	});

	test('adds a second passkey on another device, renames it and removes one of two without a confirmation', async ({
		page,
		browser,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await addAuthenticator(page);
		await openPasskeys(page, baseURL, person.email);
		await addPasskey(page, 'Arbeitslaptop');

		// Another device: its own browser, its own authenticator, the same person.
		const phone = await browser.newContext({ baseURL, locale: 'de-DE' });
		const second = await phone.newPage();
		await isolate(second);
		await addAuthenticator(second);
		await openPasskeys(second, baseURL, person.email);
		await expect(second.getByRole('list', { name: 'Deine Passkeys' })).toContainText(
			'Arbeitslaptop'
		);
		await addPasskey(second, 'Telefon');
		expect(await passkeyIdsOf(person.id)).toHaveLength(2);

		// Rename.
		await second.getByRole('button', { name: 'Telefon umbenennen' }).click();
		const renameDialog = second.getByRole('dialog', { name: 'Passkey umbenennen' });
		await expect(renameDialog.getByLabel('Anzeigename')).toHaveValue('Telefon');
		await renameDialog.getByLabel('Anzeigename').fill('Mein Telefon');
		await renameDialog.getByRole('button', { name: 'Name speichern' }).click();
		await expect(
			second.getByRole('status').filter({ hasText: 'Der Passkey heißt jetzt' })
		).toBeVisible();
		await expect(second.getByRole('list', { name: 'Deine Passkeys' })).toContainText(
			'Mein Telefon'
		);
		expect(await countAudit('passkey.rename', person.id)).toBe(1);

		// A name that is not valid is explained, and the dialog stays open.
		await second.getByRole('button', { name: 'Mein Telefon umbenennen' }).click();
		await renameDialog.getByLabel('Anzeigename').fill('a'.repeat(61));
		await renameDialog.getByRole('button', { name: 'Name speichern' }).click();
		await expect(renameDialog.getByRole('alert')).toContainText(
			'Der Name braucht 1 bis 60 Zeichen'
		);
		await renameDialog.getByRole('button', { name: 'Abbrechen' }).click();
		await expect(renameDialog).toHaveCount(0);

		// One of two goes without being asked who is there, and the confirmation says what follows.
		const dialog = await removePasskey(second, 'Arbeitslaptop');
		await expect(dialog).toContainText(
			'Deine anderen Passkeys und der Code per E-Mail funktionieren weiter'
		);
		await dialog.getByRole('button', { name: 'Passkey entfernen', exact: true }).click();
		await expect(
			second.getByRole('status').filter({ hasText: 'Der Passkey „Arbeitslaptop“ ist entfernt.' })
		).toBeVisible();
		await expect(second.getByRole('list', { name: 'Deine Passkeys' })).not.toContainText(
			'Arbeitslaptop'
		);
		await expect(second.getByRole('dialog', stepUpTitle)).toHaveCount(0);
		expect(await passkeyIdsOf(person.id)).toHaveLength(1);
		expect(await countAudit('passkey.remove', person.id)).toBe(1);
		expect(await countAudit('auth.step_up.success', person.id)).toBe(0);
		await phone.close();
	});

	test('refuses the last passkey until the person confirms it is them, then a passkey assertion removes it', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await addAuthenticator(page);
		await openPasskeys(page, baseURL, person.email);
		await addPasskey(page, 'Einziger');

		const dialog = await removePasskey(page, 'Einziger');
		await expect(dialog).toContainText('ist dein letzter Passkey');
		await expect(dialog).toContainText('Code per E-Mail an');

		// The confirmation asks who is there. Giving up leaves the passkey where it is.
		await dialog.getByRole('button', { name: 'Passkey entfernen', exact: true }).click();
		const confirmation = page.getByRole('dialog', stepUpTitle);
		await expect(confirmation).toBeVisible();
		await confirmation.getByRole('button', { name: 'Abbrechen' }).click();
		await expect(confirmation).toHaveCount(0);
		expect(await passkeyIdsOf(person.id)).toHaveLength(1);
		expect(await countAudit('passkey.remove', person.id)).toBe(0);
		await page.reload();
		await expect(page.getByRole('list', { name: 'Deine Passkeys' })).toContainText('Einziger');

		// Again, and this time with the passkey, from the keyboard alone: the first
		// button of the dialog has the focus, and the removal goes on by itself.
		await removePasskey(page, 'Einziger').then((again) =>
			again.getByRole('button', { name: 'Passkey entfernen', exact: true }).click()
		);
		await expect(page.getByRole('dialog', stepUpTitle)).toBeVisible();
		await expect(page.getByRole('button', { name: 'Mit Passkey bestätigen' })).toBeFocused();
		await page.keyboard.press('Enter');

		await expect(page.getByRole('heading', { name: 'Noch kein Passkey' })).toBeVisible();
		await expect(
			page
				.getByRole('status')
				.filter({ hasText: 'Du meldest dich jetzt mit einem Code per E-Mail an' })
		).toBeVisible();
		expect(await passkeyIdsOf(person.id)).toHaveLength(0);
		expect(await countAudit('auth.step_up.success', person.id)).toBe(1);
		expect(await countAudit('passkey.remove', person.id)).toBe(1);
		// The confirmation held: the session is the one it was, and it is still signed in.
		await page.reload();
		await expect(page.getByRole('navigation', { name: 'Konto' })).toBeVisible();
	});

	test('takes a code from the mail for the same confirmation', async ({ page, baseURL }) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await addAuthenticator(page);
		await openPasskeys(page, baseURL, person.email);
		await addPasskey(page, 'Einziger');

		const dialog = await removePasskey(page, 'Einziger');
		await dialog.getByRole('button', { name: 'Passkey entfernen', exact: true }).click();
		const confirmation = page.getByRole('dialog', stepUpTitle);
		await expect(confirmation).toBeVisible();

		const since = new Date();
		await confirmation.getByRole('button', { name: 'Code per E-Mail schicken' }).click();
		await expect(confirmation.getByLabel('Sechsstelliger Code')).toBeFocused();
		await expect(confirmation).toContainText(`Wir haben einen Code an ${person.email} geschickt`);
		const code = extractCode(await waitForMessage(person.email, { since, subject: /Anmeldecode/ }));

		// A wrong code says how many tries are left, and the right one goes through.
		const wrong = code === '000000' ? '000001' : '000000';
		await confirmation.getByLabel('Sechsstelliger Code').fill(wrong);
		await confirmation.getByRole('button', { name: 'Bestätigen', exact: true }).click();
		await expect(confirmation.getByRole('alert')).toContainText('Versuche übrig: 4');
		expect(await passkeyIdsOf(person.id)).toHaveLength(1);

		await confirmation.getByLabel('Sechsstelliger Code').fill(code);
		await confirmation.getByRole('button', { name: 'Bestätigen', exact: true }).click();
		await expect(page.getByRole('heading', { name: 'Noch kein Passkey' })).toBeVisible();
		expect(await passkeyIdsOf(person.id)).toHaveLength(0);
		expect(await countAudit('auth.step_up.failure', person.id)).toBe(1);
		expect(await countAudit('auth.step_up.success', person.id)).toBe(1);
	});

	test('sends a person whose sign-in is a day old to sign in again, and back to the passkeys', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await addAuthenticator(page);
		await openPasskeys(page, baseURL, person.email);
		await ageSession(page, 2);

		await page.getByRole('button', passkeyButton).click();
		const alert = page.getByRole('alert').filter({ hasText: 'Melde dich neu an' });
		await expect(alert).toContainText('Deine Anmeldung ist älter als ein Tag');
		expect(await passkeyIdsOf(person.id)).toHaveLength(0);

		// Signing out and in again, by the code, and the sign-in page leads back here.
		await alert.getByRole('button', { name: 'Neu anmelden' }).click();
		await expect(page).toHaveURL(/\/sign-in\?redirectTo=%2Fsettings%2Fpasskeys$/);
		const code = await requestCodeOnPage(page, person.email);
		await page.getByLabel(de.code).fill(code);
		await page.getByRole('button', { name: de.submitCode }).click();
		await page.getByRole('button', { name: 'Nicht jetzt' }).click();
		await expect(page).toHaveURL('/settings/passkeys');

		await addPasskey(page, 'Nach der Anmeldung');
		expect(await passkeyIdsOf(person.id)).toHaveLength(1);
	});

	test('does not let a second person list, rename or remove the passkeys of the first, even by their ids', async ({
		browser,
		baseURL
	}) => {
		const owner = await createAcceptedPerson({ name: 'Owner' });
		const stranger = await createAcceptedPerson({ name: 'Stranger' });
		const ownerContext = await browser.newContext({ baseURL, locale: 'de-DE' });
		const ownerPage = await ownerContext.newPage();
		await isolate(ownerPage);
		await addAuthenticator(ownerPage);
		await openPasskeys(ownerPage, baseURL, owner.email);
		await addPasskey(ownerPage, 'Geheimer Passkey');
		const [theirId] = await passkeyIdsOf(owner.id);
		expect(theirId).toBeDefined();

		const strangerContext = await browser.newContext({ baseURL, locale: 'de-DE' });
		const strangerPage = await strangerContext.newPage();
		await isolate(strangerPage);
		await signInWithoutPage(strangerPage, baseURL ?? '', stranger.email);
		await strangerPage.goto('/settings/passkeys');
		// The page of the second person shows nothing of the first.
		await expect(strangerPage.getByRole('heading', { name: 'Noch kein Passkey' })).toBeVisible();
		await expect(strangerPage.locator('main')).not.toContainText('Geheimer Passkey');

		// Called as the enhanced forms call it, with the id of the other person's passkey, with a
		// confirmation of identity as well, so that nothing but ownership is in the way.
		const headers = {
			origin: baseURL ?? '',
			'x-sveltekit-action': 'true',
			accept: 'application/json'
		};
		const since = new Date();
		const asked = await strangerPage.request.post('/api/auth/email-otp/send-verification-otp', {
			headers: { origin: baseURL ?? '' },
			data: { email: stranger.email, type: 'sign-in' }
		});
		expect(asked.ok()).toBe(true);
		const code = extractCode(
			await waitForMessage(stranger.email, { since, subject: /Anmeldecode|sign-in code/i })
		);
		const confirmed = await strangerPage.request.post('/step-up/code', {
			headers: { origin: baseURL ?? '' },
			data: { code }
		});
		expect(confirmed.status()).toBe(200);

		const answers: unknown[] = [];
		const attempts: [string, Record<string, string>][] = [
			['remove', { id: theirId ?? '' }],
			['rename', { id: theirId ?? '', name: 'Hijacked' }],
			['remove', { id: '019a0000-0000-7000-8000-000000000000' }],
			['rename', { id: '019a0000-0000-7000-8000-000000000000', name: 'Hijacked' }]
		];
		for (const [action, form] of attempts) {
			const response = await strangerPage.request.post(`/settings/passkeys?/${action}`, {
				headers,
				form
			});
			const body = (await response.json()) as { type: string; status: number; data: string };
			expect(body.type, action).toBe('failure');
			expect(body.status, action).toBe(404);
			answers.push(body);
		}
		// The answer for the passkey of another person is the one for an id that nobody has:
		// the data carries the id that was asked for, and nothing else differs.
		const strip = (answer: unknown) =>
			JSON.stringify(answer).replace(/019a0000-0000-7000-8000-000000000000|[0-9a-f-]{36}/g, 'ID');
		expect(strip(answers[0])).toBe(strip(answers[2]));
		expect(strip(answers[1])).toBe(strip(answers[3]));

		expect(await passkeyIdsOf(owner.id)).toEqual([theirId]);
		await ownerPage.reload();
		await expect(ownerPage.getByRole('list', { name: 'Deine Passkeys' })).toContainText(
			'Geheimer Passkey'
		);
		expect(await countAudit('passkey.remove', owner.id)).toBe(0);
		expect(await countAudit('passkey.rename', owner.id)).toBe(0);
		expect(await countAudit('passkey.remove', stranger.id)).toBe(0);
		await ownerContext.close();
		await strangerContext.close();
	});

	test('refuses the actions to someone who is not signed in', async ({ request, baseURL }) => {
		for (const action of ['remove', 'rename']) {
			const asJson = await request.post(`/settings/passkeys?/${action}`, {
				headers: { origin: baseURL ?? '', accept: 'application/json' },
				form: { id: '019a0000-0000-7000-8000-000000000000', name: 'x' }
			});
			expect(asJson.status(), action).toBe(401);
			const asForm = await request.post(`/settings/passkeys?/${action}`, {
				headers: { origin: baseURL ?? '', accept: 'text/html' },
				form: { id: '019a0000-0000-7000-8000-000000000000', name: 'x' },
				maxRedirects: 0
			});
			expect(asForm.status(), action).toBe(303);
			expect(asForm.headers().location).toBe('/sign-in');
		}
	});

	test('says the same in English', async ({ browser, baseURL }) => {
		const context = await browser.newContext({ baseURL, locale: 'en-GB' });
		const page = await context.newPage();
		await isolate(page);
		const person = await createAcceptedPerson({ locale: 'en', name: 'Mia Member' });
		await addAuthenticator(page);
		await signInWithoutPage(page, baseURL ?? '', person.email);
		await page.goto('/settings/passkeys');
		await expect(page.getByRole('heading', { name: 'No passkey yet' })).toBeVisible();
		await page.getByLabel('Name (optional)').fill('Work laptop');
		await page.getByRole('button', { name: 'Add a passkey', exact: true }).click();
		await expect(page.getByRole('status').filter({ hasText: 'Passkey added.' })).toBeVisible();
		await page.getByRole('button', { name: 'Remove Work laptop' }).click();
		const dialog = page.getByRole('dialog', { name: 'Remove passkey?' });
		await expect(dialog).toContainText('is your last passkey');
		await dialog.getByRole('button', { name: 'Remove passkey', exact: true }).click();
		await expect(page.getByRole('dialog', { name: 'Confirm it is you' })).toBeVisible();
		await context.close();
	});
});

test.describe('the sessions', () => {
	const endOther = { name: /^Sitzung beenden: / };
	const others = { name: 'Alle anderen beenden' };

	/** A browser of its own, as another device would be, with the person signed in. */
	async function deviceOf(browser: Browser, baseURL: string | undefined, email: string) {
		const context = await browser.newContext({ baseURL, locale: 'de-DE' });
		const page = await context.newPage();
		await isolate(page);
		await signInWithoutPage(page, baseURL ?? '', email);
		return { context, page };
	}

	/** The rows of the sessions, without the header row. */
	const sessionRows = (page: Page) =>
		page.getByRole('table', { name: 'Deine Sitzungen' }).locator('tbody').getByRole('row');

	const openSessions = async (page: Page) => {
		await page.goto('/settings/sessions');
		await expect(page.getByRole('table', { name: 'Deine Sitzungen' })).toBeVisible();
	};

	test('lists this session, in plain words, and says so when there is no other', async ({
		page,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await signInWithoutPage(page, baseURL ?? '', person.email);
		await openSessions(page);

		const items = sessionRows(page);
		await expect(items).toHaveCount(1);
		await expect(items.first()).toContainText('Diese Sitzung');
		// The browser and the system in words, and nothing of the user agent text itself.
		await expect(items.first()).toContainText(/Chrome \((Linux|Windows|macOS)\)/);
		await expect(items.first()).not.toContainText('Mozilla');
		await expect(page.getByRole('columnheader', { name: 'Angemeldet' })).toBeVisible();
		await expect(page.getByRole('columnheader', { name: 'Zuletzt aktiv' })).toBeVisible();
		await expect(items.first()).toContainText('Lokales Netzwerk');
		await expect(
			items.first().getByRole('button', { name: 'Diese Sitzung abmelden' })
		).toBeVisible();

		// The empty state of the others: what is true and no button that would do nothing.
		await expect(page.getByRole('heading', { name: 'Nur diese Sitzung' })).toBeVisible();
		await expect(page.getByRole('button', others)).toHaveCount(0);
	});

	test('shows two sessions after a second sign-in, ends the other, and signs it out on its next request', async ({
		page,
		browser,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await signInWithoutPage(page, baseURL ?? '', person.email);
		const second = await deviceOf(browser, baseURL, person.email);
		await expect(second.page.getByRole('navigation', { name: 'Konto' })).toHaveCount(0);
		await second.page.goto('/');
		await expect(second.page.getByRole('navigation', { name: 'Konto' })).toBeVisible();

		await openSessions(page);
		await expect(sessionRows(page)).toHaveCount(2);
		await expect(sessionRows(page).first()).toContainText('Diese Sitzung');
		await expect(sessionRows(page).nth(1)).not.toContainText('Diese Sitzung');
		// The second device sees the same two, with the marks the other way round.
		await openSessions(second.page);
		await expect(sessionRows(second.page)).toHaveCount(2);
		await expect(sessionRows(second.page).first()).toContainText('Diese Sitzung');

		await page.getByRole('button', endOther).click();
		await expect(
			page.getByRole('status').filter({ hasText: 'Die Sitzung ist beendet' })
		).toBeVisible();
		await expect(sessionRows(page)).toHaveCount(1);
		expect(await countAudit('auth.session.revoke', person.id)).toBe(1);

		// The second device is signed out on its next request, and sent to sign in.
		await second.page.goto('/');
		await expect(second.page).toHaveURL(/\/sign-in\?redirectTo=%2F$/);
		await second.page.goto('/settings/sessions');
		await expect(second.page).toHaveURL(/\/sign-in\?redirectTo=%2Fsettings%2Fsessions$/);
		// This one is signed in still.
		await page.reload();
		await expect(page.getByRole('navigation', { name: 'Konto' })).toBeVisible();
		await second.context.close();
	});

	test('ends all the others after a confirmation, and keeps this one', async ({
		page,
		browser,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await signInWithoutPage(page, baseURL ?? '', person.email);
		const phone = await deviceOf(browser, baseURL, person.email);
		const tablet = await deviceOf(browser, baseURL, person.email);
		await openSessions(page);
		await expect(sessionRows(page)).toHaveCount(3);

		await page.getByRole('button', others).click();
		const dialog = page.getByRole('dialog', { name: 'Alle anderen Sitzungen beenden?' });
		await expect(dialog).toContainText('Diese Sitzung bleibt bestehen');
		// Giving up changes nothing.
		await dialog.getByRole('button', { name: 'Abbrechen' }).click();
		await expect(sessionRows(page)).toHaveCount(3);

		await page.getByRole('button', others).click();
		await dialog.getByRole('button', { name: 'Andere Sitzungen beenden' }).click();
		await expect(
			page.getByRole('status').filter({ hasText: 'Alle anderen Sitzungen sind beendet' })
		).toBeVisible();
		await expect(sessionRows(page)).toHaveCount(1);
		await expect(page.getByRole('heading', { name: 'Nur diese Sitzung' })).toBeVisible();
		expect(await countAudit('auth.session.revoke', person.id)).toBe(1);

		for (const device of [phone, tablet]) {
			await device.page.goto('/');
			await expect(device.page).toHaveURL(/\/sign-in/);
			await device.context.close();
		}
		await page.reload();
		await expect(page.getByRole('navigation', { name: 'Konto' })).toBeVisible();
	});

	test('signs out of this session like the button in the header, and leaves the others', async ({
		page,
		browser,
		baseURL
	}) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await signInWithoutPage(page, baseURL ?? '', person.email);
		const other = await deviceOf(browser, baseURL, person.email);
		await openSessions(page);
		await page.getByRole('button', { name: 'Diese Sitzung abmelden' }).click();
		await expect(page).toHaveURL('/sign-in');
		await page.goto('/settings/sessions');
		await expect(page).toHaveURL(/\/sign-in\?redirectTo=/);
		expect(await countAudit('auth.sign_out', person.id)).toBe(1);

		await openSessions(other.page);
		await expect(sessionRows(other.page)).toHaveCount(1);
		await other.context.close();
	});

	test('works with the keyboard alone', async ({ page, browser, baseURL }) => {
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await signInWithoutPage(page, baseURL ?? '', person.email);
		const other = await deviceOf(browser, baseURL, person.email);
		await openSessions(page);
		await expect(page.getByRole('button', others)).toBeEnabled();
		await page.getByRole('button', endOther).focus();
		await page.keyboard.press('Enter');
		await expect(sessionRows(page)).toHaveCount(1);
		// The message has the focus, because the row that was used is gone.
		await expect(
			page.getByRole('status').filter({ hasText: 'Die Sitzung ist beendet' })
		).toBeVisible();
		await other.context.close();
	});

	test('does not let a second person see or end the sessions of the first, even with their ids and tokens', async ({
		browser,
		baseURL
	}) => {
		const owner = await createAcceptedPerson({ name: 'Owner' });
		const stranger = await createAcceptedPerson({ name: 'Stranger' });
		const ownerDevice = await deviceOf(browser, baseURL, owner.email);
		const ownerSecond = await deviceOf(browser, baseURL, owner.email);
		const strangerDevice = await deviceOf(browser, baseURL, stranger.email);

		// What the first person's sessions are called inside: the id of each, which the page of
		// the other device holds in its form, and the token of each, which is in its cookie.
		const tokenOf = async (device: { context: BrowserContext }) => {
			const cookies = await device.context.cookies();
			const session = cookies.find((cookie) => cookie.name.endsWith('session_token'));
			return decodeURIComponent(session?.value ?? '').split('.')[0] ?? '';
		};
		const idSeenBy = async (device: { page: Page }) => {
			await openSessions(device.page);
			return device.page.locator('input[name="id"]').first().inputValue();
		};
		const theirs = [
			{ id: await idSeenBy(ownerSecond), token: await tokenOf(ownerDevice) },
			{ id: await idSeenBy(ownerDevice), token: await tokenOf(ownerSecond) }
		];
		for (const session of theirs) {
			expect(session.id).not.toBe('');
			expect(session.token).not.toBe('');
		}

		// The second person sees one session, their own.
		await openSessions(strangerDevice.page);
		await expect(sessionRows(strangerDevice.page)).toHaveCount(1);

		const headers = {
			origin: baseURL ?? '',
			'x-sveltekit-action': 'true',
			accept: 'application/json'
		};
		const attempts = [
			...theirs.map((session) => session.id),
			...theirs.map((session) => session.token),
			'no-such-session'
		];
		const answers: string[] = [];
		for (const id of attempts) {
			const response = await strangerDevice.page.request.post('/settings/sessions?/end', {
				headers,
				form: { id }
			});
			const body = (await response.json()) as { type: string; status: number };
			expect(body.type, id).toBe('failure');
			expect(body.status, id).toBe(404);
			answers.push(JSON.stringify(body));
		}
		// An id of another person gets the answer of an id that nobody has.
		expect(new Set(answers).size).toBe(1);

		// The paths of Better Auth do not end them either: the server does not answer them.
		for (const token of theirs.map((session) => session.token)) {
			const closed = await strangerDevice.page.request.post('/api/auth/revoke-session', {
				headers: { origin: baseURL ?? '' },
				data: { token }
			});
			expect(closed.status()).toBe(404);
		}
		// Ending all the others ends the others of the second person only.
		const others = await strangerDevice.page.request.post('/settings/sessions?/others', {
			headers,
			form: {}
		});
		expect(((await others.json()) as { type: string }).type).toBe('success');

		await ownerDevice.page.goto('/settings/sessions');
		await expect(sessionRows(ownerDevice.page)).toHaveCount(2);
		await ownerSecond.page.goto('/');
		await expect(ownerSecond.page.getByRole('navigation', { name: 'Konto' })).toBeVisible();
		expect(await countAudit('auth.session.revoke', owner.id)).toBe(0);
		for (const device of [ownerDevice, ownerSecond, strangerDevice]) await device.context.close();
	});

	test('refuses the actions to someone who is not signed in', async ({ request, baseURL }) => {
		for (const action of ['end', 'others']) {
			const asJson = await request.post(`/settings/sessions?/${action}`, {
				headers: { origin: baseURL ?? '', accept: 'application/json' },
				form: { id: 'x' }
			});
			expect(asJson.status(), action).toBe(401);
			const asForm = await request.post(`/settings/sessions?/${action}`, {
				headers: { origin: baseURL ?? '', accept: 'text/html' },
				form: { id: 'x' },
				maxRedirects: 0
			});
			expect(asForm.status(), action).toBe(303);
			expect(asForm.headers().location).toBe('/sign-in');
		}
	});

	test('says the same in English', async ({ browser, baseURL }) => {
		const context = await browser.newContext({ baseURL, locale: 'en-GB' });
		const page = await context.newPage();
		await isolate(page);
		const person = await createAcceptedPerson({ locale: 'en', name: 'Mia Member' });
		await signInWithoutPage(page, baseURL ?? '', person.email);
		const other = await deviceOf(browser, baseURL, person.email);
		await page.goto('/settings/sessions');
		await expect(page.getByRole('heading', { name: 'Sessions' })).toBeVisible();
		await expect(
			page.getByRole('table', { name: 'Your sessions' }).locator('tbody').getByRole('row').first()
		).toContainText('This session');
		await expect(page.getByRole('columnheader', { name: 'Signed in' })).toBeVisible();
		await page.getByRole('button', { name: /^End session: / }).click();
		await expect(
			page.getByRole('status').filter({ hasText: 'The session is ended' })
		).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Only this session' })).toBeVisible();
		await other.context.close();
		await context.close();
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
		const sessionCookie = async () =>
			(await page.context().cookies()).filter((cookie) => cookie.name.endsWith('session_token'));
		const before = await sessionCookie();
		expect(before).toHaveLength(1);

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
		const after = await sessionCookie();
		expect(after.map((cookie) => cookie.value)).toEqual(before.map((cookie) => cookie.value));
		const stillIn = await page.request.get('/settings/profile', { maxRedirects: 0 });
		expect(stillIn.status()).toBe(200);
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

test.describe('on a phone, the other sections', () => {
	test.use({ viewport: { width: 360, height: 740 } });

	for (const colorScheme of ['light', 'dark'] as const) {
		test(`do not scroll sideways and have targets of 44 pixels, in the ${colorScheme} theme`, async ({
			page,
			browser,
			baseURL
		}) => {
			await page.emulateMedia({ colorScheme });
			const person = await createAcceptedPerson({ name: 'Alexandra Konstantinopoulou-Schmidt' });
			await insertPasskeys(person.id, [
				'Ein Passkey mit einem sehr langen Namen, der umbrochen werden muss',
				null
			]);
			await signInWithoutPage(page, baseURL ?? '', person.email);
			const other = await browser.newContext({ baseURL, locale: 'de-DE' });
			const otherPage = await other.newPage();
			await isolate(otherPage);
			await signInWithoutPage(otherPage, baseURL ?? '', person.email);

			for (const path of ['/settings/passkeys', '/settings/sessions']) {
				await page.goto(path);
				await expect(
					page.getByRole(path.endsWith('/sessions') ? 'table' : 'list').first()
				).toBeVisible();
				await expect(page.getByRole('button').first()).toBeEnabled();
				const overflow = await page.evaluate(
					() => document.documentElement.scrollWidth - document.documentElement.clientWidth
				);
				expect(overflow, path).toBe(0);
				expect(await smallTargets(page), path).toEqual([]);
			}

			// The dialogs fit as well.
			await page.goto('/settings/passkeys');
			await page
				.getByRole('button', { name: /entfernen$/ })
				.first()
				.click();
			const dialog = page.getByRole('dialog', { name: 'Passkey entfernen?' });
			await expect(dialog).toBeVisible();
			const box = await dialog.boundingBox();
			expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= 360).toBe(true);
			await other.close();
		});
	}
});

test.describe('in English', () => {
	test.use({ locale: 'en-GB' });

	test('says the same in English', async ({ page, baseURL }) => {
		const person = await createAcceptedPerson({ locale: 'en', name: 'Mia Member' });
		await signInWithoutPage(page, baseURL ?? '', person.email);
		await page.goto('/');
		const menu = await openAccountMenu(page);
		await menu.getByRole('menuitem', { name: 'Settings' }).click();
		await expect(page).toHaveURL('/settings/profile');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
		await expect(page.getByLabel('Display name')).toHaveValue('Mia Member');
		await expect(page.getByText('Only an admin can change this address')).toBeVisible();
		await page.getByLabel('Display name').fill('x'.repeat(61));
		await page.getByRole('button', { name: 'Save' }).click();
		await expect(page.getByRole('alert')).toContainText('The name needs 1 to 60 characters');
	});
});
