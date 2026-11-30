import { randomBytes } from 'node:crypto';
import { createSessionEnder, type SessionEnder } from '@teach/auth';
import { createSessionProbe, type SessionProbe } from '@teach/auth/testing';
import { acceptInvitation, createInvitation, type Db } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { createMailer, type Mailer } from '@teach/mail';
import { Redis } from 'ioredis';
import type { Context } from './context';
import { run, type ContextFactory, type RunIo } from './run';

// Helpers for the tests of the commands. They run the real dispatcher with the services of
// the development stack that tests may use: a database made for the test, the Redis database
// 11 under a prefix of its own, and Mailpit.

export const testOrigin = 'http://localhost:5173';

export interface RunOptions {
	interactive?: boolean;
	/** Whether standard output is a terminal. */
	stdoutIsTerminal?: boolean;
	/** What a person types, one line for each question. */
	answers?: string[];
	/** Variables that replace those of the harness. */
	env?: Record<string, string | undefined>;
	now?: Date;
	/** Services that replace those of the harness. */
	services?: Partial<Pick<Context, 'db' | 'redis' | 'mailer' | 'sessions'>>;
}

export interface RunResult {
	status: number;
	out: string;
	err: string;
	/** What was written to standard output as bytes: a dump. */
	bytes: Buffer;
	/** The questions that were asked. */
	asked: string[];
}

export interface Harness {
	database: TestDatabase;
	db: Db;
	redis: Redis;
	mailer: Mailer;
	sessions: SessionEnder;
	/** Sessions made and checked by Better Auth's own code, on the storage that `sessions` ends them on. */
	probe: SessionProbe;
	keyPrefix: string;
	secret: string;
	env: Record<string, string>;
	run(argv: string[], options?: RunOptions): Promise<RunResult>;
	/** An account, made the way an invitation makes one. */
	person(options?: {
		email?: string;
		name?: string;
		role?: 'admin' | 'member';
		locale?: 'de' | 'en';
	}): Promise<{ id: string; email: string }>;
	cleanup(): Promise<void>;
}

let counter = 0;
/** An address that no other test uses; Mailpit is shared, so tests filter on the recipient. */
export const uniqueEmail = (name = 'person') =>
	`${name}.${randomBytes(4).toString('hex')}.${++counter}@example.test`;

export async function createHarness(options: { migrate?: boolean } = {}): Promise<Harness> {
	const database = await createTestDatabase({ migrate: options.migrate });
	const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
	redisUrl.pathname = '/11';
	const redis = new Redis(redisUrl.href);
	const keyPrefix = `auth:test-${randomBytes(6).toString('hex')}:`;
	const secret = randomBytes(32).toString('base64');
	// The address and not "localhost", which the first connection takes a second or more to resolve.
	const smtpHost = '127.0.0.1';
	const mailer = createMailer({
		host: smtpHost,
		port: Number(process.env.SMTP_PORT ?? 1025),
		secure: false,
		from: 'teach@localhost'
	});
	const sessions = createSessionEnder({
		db: database.db,
		redis,
		origin: testOrigin,
		secret,
		keyPrefix
	});
	const probe = createSessionProbe({
		db: database.db,
		redis,
		origin: testOrigin,
		secret,
		keyPrefix
	});
	const env: Record<string, string> = {
		ORIGIN: testOrigin,
		DATABASE_URL: database.url,
		REDIS_URL: redisUrl.href,
		BETTER_AUTH_SECRET: secret,
		SMTP_HOST: smtpHost,
		SMTP_PORT: process.env.SMTP_PORT ?? '1025',
		SMTP_SECURE: 'false',
		MAIL_FROM: 'teach@localhost'
	};

	return {
		database,
		db: database.db,
		redis,
		mailer,
		sessions,
		probe,
		keyPrefix,
		secret,
		env,

		async run(argv, runOptions = {}) {
			const out: string[] = [];
			const bytes: Buffer[] = [];
			const err: string[] = [];
			const asked: string[] = [];
			const answers = [...(runOptions.answers ?? [])];
			const io: RunIo = {
				env: { ...env, ...runOptions.env },
				stdout: (text) => out.push(text),
				stdoutBytes: (chunk) => {
					bytes.push(Buffer.from(chunk));
					return Promise.resolve();
				},
				stderr: (text) => err.push(text),
				interactive: runOptions.interactive ?? false,
				stdoutIsTerminal: runOptions.stdoutIsTerminal ?? false,
				ask: (question) => {
					asked.push(question);
					return Promise.resolve(answers.shift() ?? '');
				},
				now: () => runOptions.now ?? new Date(),
				operator: 'test-operator'
			};
			const factory: ContextFactory = (_command, commandEnv, _io, say) => ({
				context: {
					env: commandEnv,
					processEnv: io.env,
					db: runOptions.services?.db ?? (() => database.db),
					redis: runOptions.services?.redis ?? (() => redis),
					mailer: runOptions.services?.mailer ?? (() => mailer),
					sessions: runOptions.services?.sessions ?? (() => sessions),
					out: say.out,
					outBytes: io.stdoutBytes,
					err: say.err,
					interactive: io.interactive,
					stdoutIsTerminal: io.stdoutIsTerminal,
					ask: io.ask,
					now: io.now,
					operator: io.operator
				},
				close: () => Promise.resolve()
			});
			const status = await run(argv, io, factory);
			return { status, out: out.join(''), err: err.join(''), bytes: Buffer.concat(bytes), asked };
		},

		async person(personOptions = {}) {
			const email = personOptions.email ?? uniqueEmail();
			const now = new Date();
			const { token } = await createInvitation(
				database.db,
				{ email, role: personOptions.role ?? 'member' },
				{ id: null },
				now
			);
			const { user } = await acceptInvitation(database.db, token, now, {
				name: personOptions.name ?? 'Test Person',
				locale: personOptions.locale
			});
			return { id: user.id, email };
		},

		async cleanup() {
			const keys = await redis.keys(`${keyPrefix}*`);
			if (keys.length > 0) await redis.unlink(...keys);
			redis.disconnect();
			mailer.close();
			await database.drop();
		}
	};
}
