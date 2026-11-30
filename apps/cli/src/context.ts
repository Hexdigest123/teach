import type { SessionEnder } from '@teach/auth';
import type { Env } from '@teach/config';
import type { Db } from '@teach/db';
import type { Mailer } from '@teach/mail';
import type { Redis } from 'ioredis';

/**
 * What a command works with. The real one is made by `createContext`; tests make theirs
 * from a throwaway database, a Redis database of their own and the Mailpit of the
 * development stack. The services are functions, so that a command that needs none of them
 * does not open a connection, and `status` can say that one of them cannot be reached.
 */
export interface Context {
	/** The variables the command declared, validated. */
	env: Partial<Env>;
	/** The whole environment, for the settings that are not part of the app's (PG_DUMP, PSQL). */
	processEnv: Record<string, string | undefined>;
	db(): Db;
	redis(): Redis;
	mailer(): Mailer;
	sessions(): SessionEnder;
	/** A line on standard output: the result of the command, which scripts read. */
	out(line: string): void;
	/** Raw bytes on standard output, for what is not text of ours: a dump. Resolves when they are written. */
	outBytes(chunk: Uint8Array): Promise<void>;
	/** A line on standard error: what the command is about to do, questions, warnings. */
	err(line: string): void;
	/** Whether a person can be asked: standard input and standard error are a terminal. */
	interactive: boolean;
	/** Whether standard output is a terminal. */
	stdoutIsTerminal: boolean;
	/** Asks a question on the terminal and resolves with the line that was typed. */
	ask(question: string): Promise<string>;
	now(): Date;
	/** The name of the operating system user who runs the command, for the audit log. */
	operator: string;
}
