import {
	DATABASE_URL,
	MAIL_FROM,
	REDIS_URL,
	SMTP_HOST,
	SMTP_PASS,
	SMTP_PORT,
	SMTP_SECURE,
	SMTP_USER
} from '$app/env/private';
import { createDb, type Db, type DbHandle } from '@teach/db';
import { createMailer, type Mailer } from '@teach/mail';
import type { Redis } from 'ioredis';
import { createRedis } from './redis.ts';

// All are created on first use, not when this module loads: the build imports
// server modules without an environment, and a test may never need them.
let database: DbHandle | undefined;
let redis: Redis | undefined;
let mailer: Mailer | undefined;

export function getDb(): Db {
	database ??= createDb(DATABASE_URL);
	return database.db;
}

export function getRedis(): Redis {
	redis ??= createRedis(REDIS_URL);
	return redis;
}

/** Sends over SMTP: Mailpit in development, the mail provider in production. */
export function getMailer(): Mailer {
	mailer ??= createMailer({
		host: SMTP_HOST,
		port: SMTP_PORT,
		secure: SMTP_SECURE,
		user: SMTP_USER,
		pass: SMTP_PASS,
		from: MAIL_FROM
	});
	return mailer;
}

/**
 * Closes whatever was opened. An open pool or a client that keeps trying to
 * reconnect would keep the process alive after the server has stopped.
 */
export async function closeConnections(): Promise<void> {
	const open = database;
	database = undefined;
	redis?.disconnect();
	redis = undefined;
	mailer?.close();
	mailer = undefined;
	await open?.close();
}
