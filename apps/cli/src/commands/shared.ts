import { isEmailAddress, normaliseEmail } from '@teach/core';
import { findUserByEmail, type UserSummary } from '@teach/db';
import type { Context } from '../context';
import { Failure, UsageError } from '../errors';
import { printable } from '../format';

/** The first part of the detail of every audit entry that the command line writes. */
export function via(ctx: Context): { via: 'cli'; operator: string } {
	return { via: 'cli', operator: ctx.operator };
}

/** An address from the command line, in the form the database keeps; anything else is a usage error. */
export function addressArgument(text: string | undefined): string {
	const email = normaliseEmail(text ?? '');
	if (!isEmailAddress(email)) {
		throw new UsageError(`"${printable(text ?? '')}" is not an email address.`);
	}
	return email;
}

/** The account with this address, or a failure that says there is none. */
export async function accountFor(ctx: Context, email: string): Promise<UserSummary> {
	const person = await findUserByEmail(ctx.db(), email);
	if (person === undefined) throw new Failure(`There is no account for ${printable(email)}.`);
	return person;
}

/** A variable that the command declared and so the runner has checked. */
export function declared<T>(value: T | undefined, name: string): T {
	if (value === undefined) throw new Error(`${name} was not declared by the command`);
	return value;
}

/** The environment variables that sending mail needs. */
export const mailVariables = [
	'SMTP_HOST',
	'SMTP_PORT',
	'SMTP_SECURE',
	'SMTP_USER',
	'SMTP_PASS',
	'MAIL_FROM'
] as const;

/** The environment variables that ending a person's sessions needs, with the database. */
export const sessionVariables = [
	'DATABASE_URL',
	'REDIS_URL',
	'ORIGIN',
	'BETTER_AUTH_SECRET'
] as const;
