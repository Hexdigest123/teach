import { createSessionEnder, type SessionEnder } from '@teach/auth';
import { parseEnv } from '@teach/config';
import { createDb, type DbHandle } from '@teach/db';
import { createMailer, type Mailer } from '@teach/mail';
import { Redis } from 'ioredis';
import type { Context } from './context';
import type { ContextFactory } from './run';

/**
 * A client that connects with its first command and gives up at once when Redis cannot be
 * reached, so that a command fails with a message instead of waiting for Redis to come back.
 */
export function createRedis(url: string): Redis {
	const client = new Redis(url, {
		lazyConnect: true,
		maxRetriesPerRequest: 1,
		connectTimeout: 3_000,
		retryStrategy: () => null
	});
	// A failed connection rejects the command that needed it.
	client.on('error', () => {});
	return client;
}

/**
 * The context of a real run. Each service is made when a command first asks for it, from the
 * variables that service needs and no others, and everything that was opened is closed when the
 * command is over.
 */
export const createContext: ContextFactory = (_command, env, io, say) => {
	let database: DbHandle | undefined;
	let redis: Redis | undefined;
	let mailer: Mailer | undefined;
	let sessions: SessionEnder | undefined;

	const context: Context = {
		env,
		processEnv: io.env,
		db() {
			database ??= createDb(parseEnv(io.env, ['DATABASE_URL']).DATABASE_URL);
			return database.db;
		},
		redis() {
			redis ??= createRedis(parseEnv(io.env, ['REDIS_URL']).REDIS_URL);
			return redis;
		},
		mailer() {
			if (mailer === undefined) {
				const smtp = parseEnv(io.env, [
					'SMTP_HOST',
					'SMTP_PORT',
					'SMTP_SECURE',
					'SMTP_USER',
					'SMTP_PASS',
					'MAIL_FROM'
				]);
				mailer = createMailer({
					host: smtp.SMTP_HOST,
					port: smtp.SMTP_PORT,
					secure: smtp.SMTP_SECURE,
					user: smtp.SMTP_USER,
					pass: smtp.SMTP_PASS,
					from: smtp.MAIL_FROM
				});
			}
			return mailer;
		},
		sessions() {
			if (sessions === undefined) {
				const site = parseEnv(io.env, ['ORIGIN', 'BETTER_AUTH_SECRET']);
				sessions = createSessionEnder({
					db: context.db(),
					redis: context.redis(),
					origin: site.ORIGIN,
					secret: site.BETTER_AUTH_SECRET
				});
			}
			return sessions;
		},
		out: say.out,
		outBytes: io.stdoutBytes,
		err: say.err,
		interactive: io.interactive,
		stdoutIsTerminal: io.stdoutIsTerminal,
		ask: io.ask,
		now: io.now,
		operator: io.operator
	};

	return {
		context,
		async close() {
			redis?.disconnect();
			mailer?.close();
			await database?.close();
		}
	};
};
