import { parseEnv } from '@teach/config';
import { createDb } from './client';
import { runMigrations } from './migrate';

const env = parseEnv(process.env, ['DATABASE_URL']);
const { db, close } = createDb(env.DATABASE_URL);

try {
	await runMigrations(db);
	console.log('Migrations applied.');
} finally {
	await close();
}
