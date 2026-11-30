import { parseEnvValue, publishedSecret, secretIssue, type EnvKey } from '@teach/config';
import { countPendingInvitations, countUsers, ping } from '@teach/db';
import { migrationStatus } from '@teach/db/migrate';
import type { Command } from '../command';
import type { Context } from '../context';
import { printable } from '../format';

interface Check {
	name: string;
	ok: boolean;
	detail: string;
}

const patience = 8_000;

/** Fails with a timeout when the work takes too long, so that one dead service does not hold the report. */
async function within<T>(work: () => Promise<T>): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			work(),
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error('no answer in time')), patience);
			})
		]);
	} finally {
		clearTimeout(timer);
	}
}

/** What is known of a failure, in one line and without the values of the environment. */
function reason(error: unknown): string {
	if (!(error instanceof Error)) return 'failed';
	const code = (error as { code?: unknown }).code;
	const name = typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? code : error.name;
	const message = (error.message.split('\n')[0] ?? '').slice(0, 160);
	return printable(message === '' ? name : `${name}: ${message}`);
}

async function check(name: string, work: () => Promise<string>): Promise<Check> {
	try {
		return { name, ok: true, detail: await within(work) };
	} catch (error) {
		return { name, ok: false, detail: reason(error) };
	}
}

/** The value of one variable of the environment, or the reason it cannot be used. */
function variable<K extends EnvKey>(
	env: Record<string, string | undefined>,
	key: K
): { value: ReturnType<typeof parseEnvValue<K>> } | { problem: string } {
	try {
		return { value: parseEnvValue(key, env[key]) };
	} catch (error) {
		return { problem: `${key} ${error instanceof Error ? error.message : 'is not valid'}` };
	}
}

async function run(ctx: Context): Promise<number> {
	const now = ctx.now();
	const env = ctx.processEnv;

	const smtpAddress = `${env.SMTP_HOST ?? '?'}:${env.SMTP_PORT ?? '?'}`;
	const [database, redis, smtp] = await Promise.all([
		check('PostgreSQL', async () => {
			await ping(ctx.db());
			return 'reachable';
		}),
		check('Redis', async () => {
			const answer = await ctx.redis().ping();
			if (answer !== 'PONG') throw new Error('unexpected answer');
			return 'reachable';
		}),
		check('SMTP', async () => {
			await ctx.mailer().verify();
			return `reachable at ${smtpAddress}`;
		})
	]);

	const checks: Check[] = [database, redis, smtp];
	if (database.ok) {
		checks.push(
			await check('Migrations', async () => {
				const status = await migrationStatus(ctx.db());
				if (status.pending.length > 0) {
					throw new Error(
						`${status.pending.length} not applied (${status.pending.join(', ')}); run \`teach db migrate\``
					);
				}
				if (status.applied > status.onDisk.length) {
					throw new Error(
						`the database has ${status.applied} migrations and this release knows ${status.onDisk.length}`
					);
				}
				return `${status.applied} applied, ${status.onDisk.length} on disk`;
			}),
			await check('Accounts', async () => {
				const counts = await countUsers(ctx.db());
				const pending = await countPendingInvitations(ctx.db(), now);
				return `accounts ${counts.total}, admins ${counts.admins}, pending invitations ${pending}`;
			})
		);
	} else {
		checks.push(
			{ name: 'Migrations', ok: false, detail: 'unknown: the database cannot be reached' },
			{ name: 'Accounts', ok: false, detail: 'unknown: the database cannot be reached' }
		);
	}

	const origin = variable(env, 'ORIGIN');
	checks.push(
		'problem' in origin
			? { name: 'Origin', ok: false, detail: origin.problem }
			: { name: 'Origin', ok: true, detail: origin.value }
	);

	const secret = variable(env, 'BETTER_AUTH_SECRET');
	if ('problem' in secret) {
		checks.push({ name: 'Secret', ok: false, detail: secret.problem });
	} else {
		// Never the secret itself: only whether it is the one that is published with the code.
		const originValue = 'value' in origin ? origin.value : undefined;
		const issue = secretIssue(originValue, secret.value);
		if (issue !== undefined) {
			checks.push({
				name: 'Secret',
				ok: false,
				detail:
					'BETTER_AUTH_SECRET is the placeholder of .env.example, which is published, on a site served over https'
			});
		} else if (secret.value.toLowerCase().includes(publishedSecret)) {
			checks.push({
				name: 'Secret',
				ok: true,
				detail: 'the placeholder of .env.example: fine for development, refused on https'
			});
		} else {
			checks.push({ name: 'Secret', ok: true, detail: 'set, and not the published placeholder' });
		}
	}

	const width = Math.max(...checks.map((entry) => entry.name.length));
	for (const entry of checks) {
		ctx.out(`${entry.name.padEnd(width)}  ${entry.ok ? 'ok    ' : 'FAILED'}  ${entry.detail}`);
	}
	const failed = checks.filter((entry) => !entry.ok).length;
	ctx.out(
		failed === 0 ? 'Everything is in order.' : `${failed} of ${checks.length} checks failed.`
	);
	return failed === 0 ? 0 : 1;
}

export const status: Command = {
	path: ['status'],
	summary: 'Check the services, the migrations and the accounts.',
	usage: '',
	description: [
		'Reports whether PostgreSQL, Redis and the SMTP server can be reached, whether the',
		'migrations on disk are applied, how many accounts, admins and pending invitations there',
		'are, the site address, and whether BETTER_AUTH_SECRET is the placeholder of .env.example',
		'(the secret itself is never printed). The exit status is 1 when anything is wrong.'
	].join('\n'),
	options: {},
	positionals: [],
	// Each check reads its own variables and says which is missing; none stops the others.
	env: [],
	run: (ctx) => run(ctx)
};
