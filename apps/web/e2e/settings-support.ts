import type { Page } from '@playwright/test';
import { parseEnv } from '@teach/config';
import { createDb } from '@teach/db';
import { Redis } from 'ioredis';
// Loads the .env of the repository, which the helpers below read.
import './support.ts';

// Helpers of the settings tests that look behind the page: at the sessions in
// Redis and at the passkeys in the database. The tests run against the shared
// development database, and nothing here changes anything but what a test asks for.

/** The token of the session that the page holds, from its cookie. */
async function sessionToken(page: Page): Promise<string> {
	const cookies = await page.context().cookies();
	const cookie = cookies.find((entry) => entry.name.endsWith('better-auth.session_token'));
	if (cookie === undefined) throw new Error('The page holds no session');
	// The cookie is `token.signature`, escaped for a header.
	return decodeURIComponent(cookie.value).split('.')[0] ?? '';
}

/**
 * Makes the session of the page `days` old, the way waiting would. A passkey is
 * added only by a session that started in the last day.
 */
export async function ageSession(page: Page, days: number): Promise<void> {
	const { REDIS_URL } = parseEnv(process.env, ['REDIS_URL']);
	const token = await sessionToken(page);
	const redis = new Redis(REDIS_URL);
	try {
		const key = `auth:${token}`;
		const stored = await redis.get(key);
		if (stored === null) throw new Error('The session is not in Redis');
		const parsed = JSON.parse(stored) as { session: { createdAt: string } };
		parsed.session.createdAt = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
		await redis.set(key, JSON.stringify(parsed), 'KEEPTTL');
	} finally {
		redis.disconnect();
	}
}

/** The ids of the passkeys of a person, oldest first. */
export async function passkeyIdsOf(userId: string): Promise<string[]> {
	const { DATABASE_URL } = parseEnv(process.env, ['DATABASE_URL']);
	const handle = createDb(DATABASE_URL);
	try {
		const { rows } = await handle.pool.query<{ id: string }>(
			'select id from passkey where user_id = $1 order by created_at, id',
			[userId]
		);
		return rows.map((row) => row.id);
	} finally {
		await handle.close();
	}
}
