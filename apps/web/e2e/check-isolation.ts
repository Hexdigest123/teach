import { spawnSync } from 'node:child_process';
import { createDb } from '@teach/db';
import { useE2eEnvironment } from './environment.ts';

// `bun run test:e2e:isolation`: runs the browser tests and shows that the development
// database has the same number of rows in `user`, `invitation` and `audit_log` after the
// run as before it. Arguments go on to Playwright. Run it while nothing else writes to
// the development database, such as a development server in use.

const tables = ['user', 'invitation', 'audit_log'] as const;
const environment = useE2eEnvironment();

async function counts(): Promise<Record<(typeof tables)[number], number>> {
	const handle = createDb(environment.developmentDatabaseUrl);
	try {
		const { rows } = await handle.pool.query<Record<string, string>>(
			`select (select count(*) from "user") as "user",
			        (select count(*) from invitation) as invitation,
			        (select count(*) from audit_log) as audit_log`
		);
		const row = rows[0] ?? {};
		return {
			user: Number(row.user),
			invitation: Number(row.invitation),
			audit_log: Number(row.audit_log)
		};
	} finally {
		await handle.close();
	}
}

const before = await counts();
const run = spawnSync('bun', ['run', 'test:e2e', ...process.argv.slice(2)], {
	cwd: new URL('..', import.meta.url),
	stdio: 'inherit'
});
const after = await counts();

console.log(
	`Development database ${new URL(environment.developmentDatabaseUrl).pathname.slice(1)}:`
);
let changed = false;
for (const table of tables) {
	const same = before[table] === after[table];
	changed ||= !same;
	console.log(
		`  ${table}: ${before[table]} before, ${after[table]} after${same ? '' : '  CHANGED'}`
	);
}
if (run.status !== 0) console.log(`The browser tests ended with status ${run.status ?? 'none'}.`);
process.exit(changed ? 1 : (run.status ?? 1));
