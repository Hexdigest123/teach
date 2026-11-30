import { expect, test, type Page } from '@playwright/test';
import { chooseOption } from './menu-support.ts';
import { findInvitationByToken } from '@teach/db';
import { extractLink, waitForMessage } from '@teach/mail/testing';
import { formatMoment } from '../src/lib/format.ts';
import {
	createAccount,
	openDatabase,
	ownAddress,
	signInWithCode,
	uniqueEmail
} from './admin-support.ts';

// Needs the Compose stack: PostgreSQL, Redis and Mailpit must be running. The
// tests share the development database with other runs, so each one makes its
// own accounts and addresses and finds its rows by them, never by position.

const timeZone = 'Asia/Tokyo';
const unknownId = '019a0000-0000-7000-8000-000000000000';

/** The token of an invitation link: the last part of its path. */
function tokenOf(link: string): string {
	return new URL(link).pathname.split('/').at(-1) ?? '';
}

async function invitationStatus(token: string) {
	const handle = openDatabase();
	try {
		return (await findInvitationByToken(handle.db, token, new Date()))?.status;
	} finally {
		await handle.close();
	}
}

/** Narrows the table to one address, as an admin does with the search field. */
async function findRow(page: Page, email: string) {
	await page.getByLabel('Adresse suchen').fill(email);
	await page.getByRole('button', { name: 'Anwenden' }).click();
	const row = page.getByRole('row', {
		name: new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
	});
	await expect(row).toBeVisible();
	return row;
}

test.describe('the admin area for an admin', () => {
	test('invites, sends again and revokes, and the audit log shows it', async ({
		page,
		context,
		baseURL
	}) => {
		test.setTimeout(120_000);
		const origin = baseURL ?? '';
		const admin = await createAccount('admin', { timeZone });
		await signInWithCode(context, origin, admin.email);

		await test.step('the admin area opens on the invitations, with its two sections', async () => {
			await page.goto('/admin');
			await expect(page).toHaveURL(/\/admin\/invitations$/);
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Einladungen');
			const nav = page.getByRole('navigation', { name: 'Verwaltung' });
			await expect(nav.getByRole('link', { name: 'Einladungen' })).toHaveAttribute(
				'aria-current',
				'page'
			);
			await expect(nav.getByRole('link', { name: 'Audit-Protokoll' })).toBeVisible();
		});

		const invitee = uniqueEmail('invitee');
		let firstToken = '';
		let secondToken = '';

		await test.step('creating an invitation mails the link, in the language chosen', async () => {
			const form = page.locator('form[action="?/create"]');
			await form.getByLabel('E-Mail-Adresse').fill(invitee);
			await chooseOption(form, 'Rolle', 'Mitglied');
			await chooseOption(form, 'Sprache der E-Mail', 'English');
			const since = new Date(Date.now() - 2_000);
			await form.getByRole('button', { name: 'Einladung senden' }).click();

			await expect(page.getByRole('status')).toHaveText(
				`Die Einladung an ${invitee} ist unterwegs.`
			);
			const message = await waitForMessage(invitee, { since });
			expect(message.subject).toBe('Ada Admin invited you to teach');
			expect(message.locale).toBe('en');
			firstToken = tokenOf(extractLink(message, { startsWith: `${origin}/invite/` }));
			expect(firstToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
			expect(await invitationStatus(firstToken)).toBe('pending');

			// The form is empty again for the next invitation.
			await expect(form.getByLabel('E-Mail-Adresse')).toHaveValue('');
		});

		await test.step('the table lists it as open, and the token is nowhere on the page', async () => {
			const row = await findRow(page, invitee);
			await expect(row).toContainText('Offen');
			await expect(row).toContainText('Mitglied');
			await expect(row).toContainText('Ada Admin');
			const html = await page.content();
			expect(html).not.toContain(firstToken);
		});

		await test.step('sending it again asks first, then mails a new link and kills the old one', async () => {
			await page.getByRole('button', { name: `Erneut senden an ${invitee}` }).click();
			const dialog = page.getByRole('dialog', { name: 'Einladung erneut senden?' });
			await expect(dialog).toBeVisible();
			await expect(dialog).toContainText(invitee);
			await expect(dialog).toContainText('Der bisherige Link funktioniert dann nicht mehr.');

			const since = new Date(Date.now() - 2_000);
			await dialog.getByRole('button', { name: 'Erneut senden' }).click();
			await expect(page.getByRole('status')).toHaveText(
				`Neue Einladung an ${invitee} gesendet. Der alte Link gilt nicht mehr.`
			);
			await expect(dialog).toBeHidden();

			// Newest first: the mail since the click is the second one.
			const message = await waitForMessage(invitee, { since });
			expect(message.subject).toBe('Ada Admin lädt dich zu teach ein');
			expect(message.locale).toBe('de');
			secondToken = tokenOf(extractLink(message, { startsWith: `${origin}/invite/` }));
			expect(secondToken).not.toBe(firstToken);

			// In the database: the first link finds nothing, the second one a pending invitation.
			expect(await invitationStatus(firstToken)).toBeUndefined();
			expect(await invitationStatus(secondToken)).toBe('pending');
			expect(await page.content()).not.toContain(secondToken);
		});

		await test.step('cancelling a confirmation changes nothing', async () => {
			await page.getByRole('button', { name: `Widerrufen: Einladung für ${invitee}` }).click();
			const dialog = page.getByRole('dialog', { name: 'Einladung widerrufen?' });
			await expect(dialog).toContainText('Es wird keine E-Mail verschickt.');
			await page.keyboard.press('Escape');
			await expect(dialog).toBeHidden();
			expect(await invitationStatus(secondToken)).toBe('pending');
		});

		await test.step('revoking works from the keyboard, with the safe choice focused first', async () => {
			const trigger = page.getByRole('button', { name: `Widerrufen: Einladung für ${invitee}` });
			await trigger.focus();
			await page.keyboard.press('Enter');
			const dialog = page.getByRole('dialog', { name: 'Einladung widerrufen?' });
			await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
			await page.keyboard.press('Tab');
			await expect(dialog.getByRole('button', { name: 'Widerrufen' })).toBeFocused();
			await page.keyboard.press('Enter');

			await expect(page.getByRole('status')).toHaveText(
				`Die Einladung für ${invitee} ist widerrufen.`
			);
			expect(await invitationStatus(secondToken)).toBe('revoked');
			const row = page.getByRole('row', { name: new RegExp(invitee.replace(/\./g, '\\.')) });
			await expect(row).toContainText('Widerrufen');
			// A closed invitation has nothing left to do.
			await expect(row.getByRole('button')).toHaveCount(0);
		});

		await test.step('an address that has an account gets a clear message, and no mail', async () => {
			const form = page.locator('form[action="?/create"]');
			await form.getByLabel('E-Mail-Adresse').fill(admin.email);
			await form.getByRole('button', { name: 'Einladung senden' }).click();
			await expect(page.getByRole('alert')).toHaveText(
				`${admin.email} hat schon ein Konto. Einladungen sind für Personen, die noch keines haben.`
			);
			// What was typed stays, so it can be corrected.
			await expect(form.getByLabel('E-Mail-Adresse')).toHaveValue(admin.email);
			await expect(page.getByRole('alert')).not.toContainText('Error');
		});

		await test.step('the audit log shows create, send again and revoke, in the time zone of the admin', async () => {
			await page
				.getByRole('navigation', { name: 'Verwaltung' })
				.getByRole('link', { name: 'Audit-Protokoll' })
				.click();
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Audit-Protokoll');

			await page.getByLabel('Person (Name oder Adresse)').fill(admin.email);
			await page.getByRole('button', { name: 'Anwenden' }).click();
			const table = page.getByRole('table');
			for (const action of [
				'invitation.create',
				'invitation.resend',
				'invitation.revoke',
				'auth.sign_in.code'
			]) {
				await expect(table.getByRole('cell', { name: action, exact: true }).first()).toBeVisible();
			}
			const createRow = table.getByRole('row').filter({ hasText: 'invitation.create' }).first();
			// The row says time, person and action, and no more.
			await expect(createRow).toContainText('Ada Admin');
			await expect(createRow).not.toContainText(admin.email);
			await expect(createRow).not.toContainText('Mitglied');

			// What belongs to the entry is behind the button of the row, in words.
			const opener = createRow.getByRole('button', { name: /^Details zu invitation\.create/ });
			await expect(opener).toHaveAttribute('aria-expanded', 'false');
			await opener.click();
			await expect(opener).toHaveAttribute('aria-expanded', 'true');
			const panel = page.locator(`[id="${await opener.getAttribute('aria-controls')}"]`);
			await expect(panel).toBeVisible();
			await expect(panel).toContainText(admin.email);
			await expect(panel.getByText('Rolle', { exact: true })).toBeVisible();
			await expect(panel.getByText('Mitglied', { exact: true })).toBeVisible();
			await expect(panel.getByText('Gültig bis', { exact: true })).toBeVisible();
			await expect(panel).not.toContainText('expires_at');
			await expect(panel).not.toContainText('schema_version');
			await opener.click();
			await expect(panel).toBeHidden();

			// The time is the instant of the entry in Tokyo, to the second.
			const time = createRow.locator('time');
			const instant = await time.getAttribute('datetime');
			expect(instant).not.toBeNull();
			await expect(time).toHaveText(formatMoment(instant ?? '', 'de', timeZone, 'second'));

			const html = await page.content();
			for (const secret of [firstToken, secondToken, 'token_hash', 'ip_hash']) {
				expect(html).not.toContain(secret);
			}
		});

		await test.step('the log filters by action and by day', async () => {
			await chooseOption(page, 'Aktion', 'invitation.revoke');
			await page.getByRole('button', { name: 'Anwenden' }).click();
			const actions = page
				.getByRole('table')
				.getByRole('row')
				.filter({ hasNot: page.getByRole('columnheader') });
			await expect(actions.first()).toContainText('invitation.revoke');
			for (const text of await actions.allTextContents())
				expect(text).toContain('invitation.revoke');

			const today = new Intl.DateTimeFormat('sv-SE', { timeZone }).format(new Date());
			await page.getByLabel('Von', { exact: true }).fill(today);
			await page.getByLabel('Bis', { exact: true }).fill(today);
			await page.getByRole('button', { name: 'Anwenden' }).click();
			await expect(page.getByRole('table').getByRole('row').nth(1)).toContainText(
				'invitation.revoke'
			);

			await page.getByLabel('Bis', { exact: true }).fill('2001-01-01');
			await page.getByLabel('Von', { exact: true }).fill('2000-01-01');
			await page.getByRole('button', { name: 'Anwenden' }).click();
			await expect(page.getByRole('heading', { name: 'Nichts passt' })).toBeVisible();
			await page.getByRole('link', { name: 'Zurücksetzen' }).first().click();
			await expect(page.getByRole('table')).toBeVisible();
		});

		await test.step('the log offers no way to change or delete an entry', async () => {
			// In the page itself: the header has the form that signs the person out.
			await expect(page.locator('main form[method="POST" i]')).toHaveCount(0);
			await expect(
				page.getByRole('button', { name: /lösch|bearbeit|ändern|delete|edit/i })
			).toHaveCount(0);
			// Asking the server to change it is refused too.
			const response = await context.request.post('/admin/audit', {
				headers: { 'x-forwarded-for': ownAddress(), origin },
				form: { action: 'delete' }
			});
			expect(response.status()).toBe(405);
		});
	});

	test('shows a loading state while another page of the area loads', async ({
		page,
		context,
		baseURL
	}) => {
		const admin = await createAccount('admin');
		await signInWithCode(context, baseURL ?? '', admin.email);
		await page.goto('/admin/invitations');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Einladungen');

		await page.route('**/admin/audit/__data.json*', async (route) => {
			await new Promise((resolve) => setTimeout(resolve, 1_500));
			await route.continue();
		});
		await page
			.getByRole('navigation', { name: 'Verwaltung' })
			.getByRole('link', { name: 'Audit-Protokoll' })
			.click();
		await expect(page.getByRole('status').filter({ hasText: 'Wird geladen' })).toBeAttached();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Audit-Protokoll');
		await expect(page.getByRole('status').filter({ hasText: 'Wird geladen' })).toHaveCount(0);
	});

	test('shows an empty state for a search that finds nothing, and speaks English to an English browser', async ({
		browser,
		baseURL
	}) => {
		const context = await browser.newContext({ baseURL, locale: 'en-GB' });
		try {
			const admin = await createAccount('admin', { locale: 'en' });
			await signInWithCode(context, baseURL ?? '', admin.email);
			const page = await context.newPage();
			await page.goto('/admin/invitations?q=nobody.has.this.address');
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Invitations');
			await expect(page.getByRole('heading', { name: 'Nothing matches' })).toBeVisible();
			await expect(page.getByRole('link', { name: 'Reset' }).first()).toBeVisible();
			await expect(page.getByRole('navigation', { name: 'Administration' })).toBeVisible();
			await page.getByRole('link', { name: 'Audit log' }).click();
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Audit log');
		} finally {
			await context.close();
		}
	});
});

test.describe('the admin area for everyone else', () => {
	const urls = ['/admin', '/admin/invitations', '/admin/audit'];

	test('a person who is not signed in is sent to sign in, on every URL and for every action', async ({
		request,
		page,
		baseURL
	}) => {
		const origin = baseURL ?? '';
		const address = uniqueEmail('stranger');
		for (const url of urls) {
			const response = await request.get(url, { maxRedirects: 0 });
			expect(response.status(), url).toBe(303);
			expect(response.headers().location, url).toMatch(/^\/sign-in/);
		}
		for (const action of ['create', 'resend', 'revoke']) {
			const send = (accept: string) =>
				request.post(`/admin/invitations?/${action}`, {
					maxRedirects: 0,
					headers: { 'x-forwarded-for': ownAddress(), origin, accept },
					form: { email: address, role: 'member', locale: 'de', id: unknownId }
				});

			// A form sent by the browser.
			const plain = await send('text/html');
			expect(plain.status(), action).toBe(303);
			expect(plain.headers().location, action).toBe('/sign-in');
			// A form sent by the page itself asks for JSON, and gets the answer for an API.
			const enhanced = await send('application/json');
			expect(enhanced.status(), action).toBe(401);
		}

		// A browser ends up on the sign-in page, and is told where it wanted to go.
		await page.goto('/admin/invitations');
		await expect(page).toHaveURL(/\/sign-in\?redirectTo=%2Fadmin%2Finvitations$/);

		// Nothing was written.
		const handle = openDatabase();
		try {
			const rows = await handle.pool.query('select 1 from invitation where email = $1', [address]);
			expect(rows.rowCount).toBe(0);
		} finally {
			await handle.close();
		}
	});

	test('a member gets 403 on every URL and for every action, and nothing happens', async ({
		context,
		baseURL
	}) => {
		const origin = baseURL ?? '';
		const member = await createAccount('member');
		await signInWithCode(context, origin, member.email);
		const address = uniqueEmail('blocked');

		for (const url of urls) {
			const response = await context.request.get(url, { maxRedirects: 0 });
			expect(response.status(), url).toBe(403);
		}
		const page = await context.newPage();
		for (const url of urls) {
			const response = await page.goto(url);
			expect(response?.status(), url).toBe(403);
			await expect(page.getByRole('heading', { name: 'Einladungen' })).toHaveCount(0);
		}
		for (const action of ['create', 'resend', 'revoke']) {
			const response = await context.request.post(`/admin/invitations?/${action}`, {
				maxRedirects: 0,
				headers: { 'x-forwarded-for': ownAddress(), origin },
				form: {
					email: address,
					role: 'member',
					locale: 'de',
					id: unknownId
				}
			});
			expect(response.status(), action).toBe(403);
		}

		const handle = openDatabase();
		try {
			const rows = await handle.pool.query('select 1 from invitation where email = $1', [address]);
			expect(rows.rowCount).toBe(0);
		} finally {
			await handle.close();
		}
		const mailbox = await context.request.get(
			`http://localhost:8025/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`
		);
		expect(((await mailbox.json()) as { messages_count: number }).messages_count).toBe(0);
	});
});
