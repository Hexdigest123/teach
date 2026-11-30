import { expect, test } from '@playwright/test';
import { createDb } from '@teach/db';
import { Redis } from 'ioredis';
import { e2eRedisDatabase, useE2eEnvironment } from './environment.ts';
import { sessionToken } from './settings-support.ts';
import { createAcceptedPerson, isolate, signInWithoutPage } from './support.ts';

// The browser tests leave the development database and the development Redis database as
// they are: the server and the workers are on a database and a Redis database of the run.
const environment = useE2eEnvironment();

async function countUsers(databaseUrl: string, email: string): Promise<number> {
	const handle = createDb(databaseUrl);
	try {
		const { rows } = await handle.pool.query<{ count: string }>(
			'select count(*) from "user" where email = $1',
			[email]
		);
		return Number(rows[0]?.count);
	} finally {
		await handle.close();
	}
}

test.describe('the database of the run', () => {
	test('is not the development database, and Redis database 12 is not database 0', () => {
		expect(new URL(environment.databaseUrl).pathname).toBe(`/${environment.databaseName}`);
		expect(environment.databaseName).toMatch(/_e2e_\d+$/);
		expect(environment.developmentDatabaseUrl).not.toBe(environment.databaseUrl);
		expect(new URL(environment.redisUrl).pathname).toBe(`/${e2eRedisDatabase}`);
		expect(new URL(environment.developmentRedisUrl).pathname).toBe('/0');
	});

	test('holds a person the server signs in, and the development databases do not', async ({
		page,
		baseURL
	}) => {
		await isolate(page);
		const person = await createAcceptedPerson();
		// The server finds the person only if it is on the same database as the test.
		await signInWithoutPage(page, baseURL ?? '', person.email);
		const token = await sessionToken(page);

		expect(await countUsers(environment.databaseUrl, person.email)).toBe(1);
		expect(await countUsers(environment.developmentDatabaseUrl, person.email)).toBe(0);

		const own = new Redis(environment.redisUrl);
		const development = new Redis(environment.developmentRedisUrl);
		try {
			expect(await own.exists(`auth:${token}`)).toBe(1);
			expect(await development.exists(`auth:${token}`)).toBe(0);
		} finally {
			own.disconnect();
			development.disconnect();
		}
	});
});
