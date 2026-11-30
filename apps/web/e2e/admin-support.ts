import { existsSync } from 'node:fs';
import path from 'node:path';
import type { BrowserContext } from '@playwright/test';
import { expect } from '@playwright/test';
import { parseEnv } from '@teach/config';
import { createDb, schema } from '@teach/db';
import { extractCode, waitForMessage } from '@teach/mail/testing';

// The tests read the database the server uses, which is named in the .env at
// the repository root. Variables that are already set win.
const rootEnv = path.resolve(import.meta.dirname, '../../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

/** An address of the client that no other test uses; the server reads it from X-Forwarded-For. */
export function ownAddress(): string {
	const n = Math.floor(Math.random() * 2 ** 24);
	return `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
}

let counter = 0;
/** An address that no other test, and no earlier run, has used. */
export function uniqueEmail(name: string): string {
	return `${name}.${Date.now().toString(36)}${(++counter).toString(36)}@example.test`;
}

/** The database that the running server uses, for the setup of a test and for what it checks. */
export function openDatabase() {
	const { DATABASE_URL } = parseEnv(process.env, ['DATABASE_URL']);
	return createDb(DATABASE_URL);
}

/**
 * An account written straight into the database, as if an invitation had been
 * accepted. Only a test does this, and only in the database of a test run.
 */
export async function createAccount(
	role: 'admin' | 'member',
	options: { name?: string; locale?: 'de' | 'en'; timeZone?: string } = {}
): Promise<{ id: string; email: string; name: string }> {
	const handle = openDatabase();
	try {
		const email = uniqueEmail(role);
		const name = options.name ?? (role === 'admin' ? 'Ada Admin' : 'Mia Member');
		const [row] = await handle.db
			.insert(schema.user)
			.values({
				name,
				email,
				emailVerified: true,
				role,
				locale: options.locale,
				timeZone: options.timeZone
			})
			.returning({ id: schema.user.id });
		if (!row) throw new Error('The account was not stored');
		return { id: row.id, email, name };
	} finally {
		await handle.close();
	}
}

/**
 * Signs the browser context in the way a person does without a passkey: asks
 * for a code, reads it from Mailpit and sends it back. The session cookie
 * lands in the context, so its pages are signed in.
 */
export async function signInWithCode(
	context: BrowserContext,
	origin: string,
	email: string
): Promise<void> {
	// A request that carries cookies must come from the site itself.
	const headers = { 'x-forwarded-for': ownAddress(), origin };
	const since = new Date(Date.now() - 5_000);
	const requested = await context.request.post('/api/auth/email-otp/send-verification-otp', {
		headers,
		data: { email, type: 'sign-in' }
	});
	expect(requested.status()).toBe(200);
	const code = extractCode(
		await waitForMessage(email, { since, subject: /Anmeldecode|sign-in code/ })
	);
	const response = await context.request.post('/api/auth/sign-in/email-otp', {
		headers,
		data: { email, otp: code }
	});
	expect(response.status()).toBe(200);
}
