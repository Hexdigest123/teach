import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { locales, normaliseDisplayName, type Locale } from '@teach/core';
import { isAPIError } from 'better-auth/api';
import { z } from 'zod';
import { canonicalTimeZone } from '#lib/time-zones.ts';
import type { EventAudit } from '../auth/audit.ts';
import { addressOf, headersWithClientIp } from '../auth/client-ip.ts';
import type { Auth } from '../auth/config.ts';
import { requireUser } from '../auth/guard.ts';
import type { SessionUser } from '../auth/types.ts';
import { followLanguage } from '../language.ts';

/** What the settings pages read of a request. */
export type SettingsEvent = Pick<
	RequestEvent,
	'locals' | 'url' | 'request' | 'isDataRequest' | 'getClientAddress' | 'cookies'
>;

export interface ProfileDeps {
	auth: Auth;
	/** Writes the audit entry for what the person behind the request did. */
	audit: (
		event: Pick<RequestEvent, 'locals' | 'getClientAddress'>,
		entry: EventAudit
	) => Promise<void>;
}

/** Where a person lands after a change of language: the page, once, in the new language. */
const savedQuery = 'saved=profile';

/** The profile of the signed-in person. Their address is shown and never changed here. */
export function loadProfile(event: SettingsEvent) {
	const user = requireUser(event);
	return {
		profile: {
			name: user.name,
			email: user.email,
			locale: user.locale,
			timeZone: user.timeZone
		},
		saved: event.url.searchParams.get('saved') === 'profile'
	};
}

/** Why a form did nothing. The page says it in words; the code is all that travels. */
export type ProfileProblem = 'invalid_name' | 'invalid_locale' | 'invalid_time_zone' | 'failed';

export interface ProfileValues {
	name: string;
	locale: string;
	timeZone: string;
}

function refuse(problem: ProfileProblem, values?: ProfileValues) {
	return fail(problem === 'failed' ? 500 : 400, { form: 'profile' as const, problem, values });
}

function text(data: FormData, name: string): string {
	const value = data.get(name);
	// More than any value needs: what the form sends back to the page stays small.
	return typeof value === 'string' ? value.slice(0, 200) : '';
}

const localeSchema = z.enum(locales);

type Changes = { name?: string; locale?: Locale; timeZone?: string };

/**
 * Stores the changes through Better Auth, which keeps the copy of the person in
 * their sessions in step, and writes down which fields changed. The values are
 * not written down: the log says that something changed, not what it became.
 */
async function applyChanges(
	deps: ProfileDeps,
	event: SettingsEvent,
	user: SessionUser,
	changes: Changes
): Promise<void> {
	const fields = Object.keys(changes);
	if (fields.length === 0) return;
	await deps.auth.api.updateUser({
		headers: headersWithClientIp(event.request.headers, addressOf(event)),
		body: changes
	});
	await deps.audit(event, {
		action: 'profile.update',
		entityType: 'user',
		entityId: user.id,
		detail: { fields }
	});
}

/** Saves name, language and time zone from the profile form. */
export async function updateProfile(deps: ProfileDeps, event: SettingsEvent) {
	const user = requireUser(event);
	const data = await event.request.formData();
	const values: ProfileValues = {
		name: text(data, 'name'),
		locale: text(data, 'locale'),
		timeZone: text(data, 'timeZone')
	};

	// A value that is what the account holds is left alone, so that a person who has no
	// name yet can still change their language.
	const name = values.name === user.name ? user.name : normaliseDisplayName(values.name);
	if (name === undefined) return refuse('invalid_name', values);
	const locale = localeSchema.safeParse(values.locale);
	if (!locale.success) return refuse('invalid_locale', values);
	const timeZone =
		values.timeZone === user.timeZone ? user.timeZone : canonicalTimeZone(values.timeZone.trim());
	if (timeZone === undefined) return refuse('invalid_time_zone', values);

	const changes: Changes = {};
	if (name !== user.name) changes.name = name;
	if (locale.data !== user.locale) changes.locale = locale.data;
	if (timeZone !== user.timeZone) changes.timeZone = timeZone;

	try {
		await applyChanges(deps, event, user, changes);
	} catch (error) {
		if (isAPIError(error)) return refuse('failed', values);
		throw error;
	}

	if (changes.locale !== undefined) {
		// The page is drawn again in the new language, which takes a new request.
		followLanguage(event.cookies, changes.locale, event.url.protocol === 'https:');
		redirect(303, `${event.url.pathname}?${savedQuery}`);
	}
	// The values as they are stored: a page that was drawn before the change shows them.
	return {
		form: 'profile' as const,
		saved: true as const,
		values: { name, locale: locale.data, timeZone } satisfies ProfileValues
	};
}

/**
 * Stores the language that the language switch chose for a signed-in person.
 * The account and the page never disagree, because the switch asks the server
 * first. Returns whether the language is the account's now.
 */
export async function updateLanguage(
	deps: ProfileDeps,
	event: SettingsEvent,
	chosen: unknown
): Promise<boolean> {
	const user = requireUser(event);
	const locale = localeSchema.safeParse(chosen);
	if (!locale.success) return false;
	if (locale.data === user.locale) return true;
	try {
		await applyChanges(deps, event, user, { locale: locale.data });
	} catch (error) {
		if (isAPIError(error)) return false;
		throw error;
	}
	followLanguage(event.cookies, locale.data, event.url.protocol === 'https:');
	return true;
}
