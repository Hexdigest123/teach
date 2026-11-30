import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { parseEnv } from '@teach/config';
import { acceptInvitation, createDb, createInvitation } from '@teach/db';
import { extractCode, waitForMessage } from '@teach/mail/testing';

// Helpers for the browser tests that need people, passkeys and mail. The tests run
// against the production build and the database and Redis database of the run (see
// playwright.config.ts): every person, address and client address below is new.

const rootEnv = path.resolve(import.meta.dirname, '../../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

/** A client address that no other test uses; the server reads it from X-Forwarded-For. */
export function ownAddress(): string {
	const n = Math.floor(Math.random() * 2 ** 24);
	return `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
}

/** Makes every request of the page come from an address of its own, so that no limit is shared. */
export async function isolate(page: Page): Promise<void> {
	await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': ownAddress() });
}

/** An address that no other test uses and that has no account until `createAcceptedPerson` is given it. */
export function newAddress(name = 'person'): string {
	return `${name}.${randomUUID()}@example.test`;
}

export interface Person {
	id: string;
	email: string;
}

/**
 * An invited person who accepted: the account exists, with no session and no
 * passkey, as it would after the invitation page, but with no name unless one
 * is given. The invitation is accepted in the database with the same query
 * that the page calls.
 */
export async function createAcceptedPerson(
	options: {
		email?: string;
		role?: 'admin' | 'member';
		name?: string;
		locale?: 'de' | 'en';
		timeZone?: string;
	} = {}
): Promise<Person> {
	const { DATABASE_URL } = parseEnv(process.env, ['DATABASE_URL']);
	const handle = createDb(DATABASE_URL);
	try {
		const email = options.email ?? newAddress();
		const now = new Date();
		const { token } = await createInvitation(
			handle.db,
			{ email, role: options.role ?? 'member' },
			{ id: null },
			now
		);
		const { user } = await acceptInvitation(handle.db, token, now, {
			name: options.name ?? 'Test Person',
			locale: options.locale,
			timeZone: options.timeZone
		});
		if (options.name === undefined) {
			// An account that has no name, as the header and the tables must still cope with one.
			await handle.pool.query('update "user" set name = $1 where id = $2', ['', user.id]);
		}
		return { id: user.id, email };
	} finally {
		await handle.close();
	}
}

/** The number of audit entries of one kind for a person. */
export async function countAudit(action: string, actorId: string): Promise<number> {
	const { DATABASE_URL } = parseEnv(process.env, ['DATABASE_URL']);
	const handle = createDb(DATABASE_URL);
	try {
		const { rows } = await handle.pool.query<{ count: string }>(
			'select count(*) from audit_log where action = $1 and actor_id = $2',
			[action, actorId]
		);
		return Number(rows[0]?.count ?? 0);
	} finally {
		await handle.close();
	}
}

/**
 * A passkey device for the page: a virtual authenticator of the browser that
 * has a screen lock and approves every request, as a phone or a laptop with a
 * fingerprint reader would.
 */
export async function addAuthenticator(page: Page) {
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('WebAuthn.enable');
	const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
		options: {
			protocol: 'ctap2',
			ctap2Version: 'ctap2_1',
			transport: 'internal',
			hasResidentKey: true,
			hasUserVerification: true,
			isUserVerified: true,
			automaticPresenceSimulation: true
		}
	});
	return {
		async credentials() {
			return (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials;
		}
	};
}

/**
 * Turns the passkey autofill of the sign-in page off for this page, so that a
 * test can use the button. The virtual authenticator answers the browser's
 * request for a credential on its own, as soon as it holds one, where a person
 * would have to pick it from the list. `allowAutofill` turns it on again for
 * the next page that is loaded.
 */
export async function suppressAutofill(page: Page): Promise<void> {
	await page.addInitScript(() => {
		if (sessionStorage.getItem('test.autofill') === 'on') return;
		PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
	});
}

export async function allowAutofill(page: Page): Promise<void> {
	await page.evaluate(() => sessionStorage.setItem('test.autofill', 'on'));
}

/** The subject of the message that carries the code, in either language. */
const codeSubject = /sign-in code|Anmeldecode/i;

/** What the German pages say; the tests run in German unless they say otherwise. */
export const de = {
	email: 'E-Mail-Adresse',
	sendCode: 'Code per E-Mail schicken',
	passkeyButton: 'Mit Passkey anmelden',
	code: 'Sechsstelliger Code',
	submitCode: 'Anmelden',
	resend: 'Neuen Code schicken',
	signOut: 'Abmelden'
};

/**
 * Signs the person in without the page, through the same endpoints the page
 * uses, so that a test of something else does not repeat the sign-in. The
 * cookie lands in the context of the page.
 */
export async function signInWithoutPage(page: Page, baseURL: string, email: string): Promise<void> {
	const headers = { origin: baseURL };
	const since = new Date();
	const asked = await page.request.post('/api/auth/email-otp/send-verification-otp', {
		headers,
		data: { email, type: 'sign-in' }
	});
	if (!asked.ok()) throw new Error(`The code was refused: ${asked.status()}`);
	const code = extractCode(await waitForMessage(email, { since, subject: codeSubject }));
	const signedIn = await page.request.post('/api/auth/sign-in/email-otp', {
		headers,
		data: { email, otp: code }
	});
	if (!signedIn.ok()) throw new Error(`The sign-in was refused: ${signedIn.status()}`);
}

/**
 * Asks for a code on the sign-in page and returns the code that arrived in
 * Mailpit. The page is at the code step afterwards.
 */
export async function requestCodeOnPage(page: Page, email: string): Promise<string> {
	const since = new Date();
	await page.getByLabel(de.email).fill(email);
	await page.getByRole('button', { name: de.sendCode }).click();
	await page.getByLabel(de.code).waitFor();
	return extractCode(await waitForMessage(email, { since, subject: codeSubject }));
}
