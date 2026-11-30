import { fail, redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { deviceName } from '#lib/device-name.ts';
import { addressOf, headersWithClientIp } from '../auth/client-ip.ts';
import { pageInMemory, type MemoryColumn } from '../../table-memory.ts';
import { finishView, readTableState, type TableSpec } from '../../table-query.ts';
import type { Auth } from '../auth/config.ts';
import { requireUser, signInPath } from '../auth/guard.ts';
import type { SettingsEvent } from './profile.ts';

export interface SessionDeps {
	auth: Auth;
	/** Ends the session behind the request, as the sign-out form does. */
	signOut: (event: SettingsEvent) => Promise<unknown>;
	/** The clock, for tests. */
	now?: () => Date;
}

/** What a session says about the network it was started from, as much as is safe to show. */
export type NetworkHint =
	/** The first two groups of a public address: `84.150.x.x`, or the first three of an IPv6 address. */
	| { kind: 'public'; text: string }
	/** A private, loopback or link-local address, as at home or in development. */
	| { kind: 'local' }
	| null;

const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isLocalV4([a, b]: number[]): boolean {
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		(a === 100 && b !== undefined && b >= 64 && b <= 127) ||
		(a === 169 && b === 254) ||
		(a === 172 && b !== undefined && b >= 16 && b <= 31) ||
		(a === 192 && b === 168)
	);
}

/** The eight groups of an IPv6 address, or undefined when the text is not one. */
function expandV6(address: string): number[] | undefined {
	const [head = '', tail, ...rest] = address.split('::');
	if (rest.length > 0) return undefined;
	const groups = (part: string) => (part === '' ? [] : part.split(':'));
	const front = groups(head);
	const back = tail === undefined ? [] : groups(tail);
	const missing = 8 - front.length - back.length;
	if (tail === undefined ? missing !== 0 : missing < 1) return undefined;
	const all = [...front, ...Array<string>(tail === undefined ? 0 : missing).fill('0'), ...back];
	const numbers = all.map((group) => (/^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : NaN));
	return numbers.some(Number.isNaN) ? undefined : numbers;
}

/**
 * A hint at where a session was started, from the address the server saw when it
 * started and nothing else: no lookup of a location, no new data. A public IPv4
 * address is cut to its first two parts and an IPv6 address to its first three
 * groups, which says whose network it is and not which house. An address that is
 * private or not understood says what it is, or nothing.
 */
export function networkHint(address: string | null | undefined): NetworkHint {
	const text = (address ?? '').trim().toLowerCase().split('%')[0] ?? '';
	if (text === '') return null;

	const plain = ipv4.exec(text) ?? ipv4.exec(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(text)?.[1] ?? '');
	if (plain !== null) {
		const parts = plain.slice(1).map(Number);
		if (parts.some((part) => part > 255)) return null;
		return isLocalV4(parts)
			? { kind: 'local' }
			: { kind: 'public', text: `${parts[0]}.${parts[1]}.x.x` };
	}

	const groups = expandV6(text);
	if (groups === undefined) return null;
	const [first = 0, second = 0, third = 0] = groups;
	const loopback = groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1;
	const unspecified = groups.every((group) => group === 0);
	// fc00::/7 is for private networks and fe80::/10 for the link.
	if (loopback || unspecified || (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80) {
		return { kind: 'local' };
	}
	const hex = (group: number) => group.toString(16);
	return { kind: 'public', text: `${hex(first)}:${hex(second)}:${hex(third)}::/48` };
}

async function ownSessions(deps: SessionDeps, userId: string) {
	const context = await deps.auth.$context;
	const now = (deps.now ?? (() => new Date()))();
	const sessions = await context.internalAdapter.listSessions(userId, { onlyActiveSessions: true });
	// Asked for one person, and checked once more: nothing of anyone else passes. Sessions that
	// come from Redis carry their dates as text, so they are read as dates here.
	return sessions
		.filter((session) => session.userId === userId && new Date(session.expiresAt) > now)
		.map((session) => ({
			...session,
			expiresAt: new Date(session.expiresAt),
			createdAt: new Date(session.createdAt),
			updatedAt: new Date(session.updatedAt)
		}));
}

/** What the address of the sessions table can say. */
export const sessionTable = {
	sorts: ['device', 'createdAt', 'lastActive'],
	// The most recently active first, and this one before them all.
	defaultSort: { column: 'lastActive', direction: 'desc' },
	pageSizes: [10, 25, 50],
	defaultPageSize: 10,
	searchLength: 100,
	filters: {
		scope: (value: string) => (value === 'current' || value === 'others' ? value : undefined)
	}
} as const satisfies TableSpec<'device' | 'createdAt' | 'lastActive', 'scope'>;

/** The text that the search of the sessions table looks in; the words of the page are not known here. */
function networkText(network: NetworkHint): string {
	return network === null ? '' : network.kind === 'local' ? 'local' : network.text;
}

/**
 * The sessions of the signed-in person, ordered, searched, filtered and paged as
 * the address says: by default this one first and then the most recently active.
 * The browser learns an opaque id and a summary in plain words, never the token
 * that is the secret of the session, the address or the user agent text.
 * Better Auth's own list is not used: it answers only a session that is less than
 * a day old, and the person must be able to end sessions from an older one.
 */
export async function loadSessions(deps: SessionDeps, event: SettingsEvent) {
	const user = requireUser(event);
	const current = event.locals.session?.id ?? null;
	const sessions = await ownSessions(deps, user.id);
	const all = sessions.map((session) => ({
		id: session.id,
		current: session.id === current,
		createdAt: session.createdAt.toISOString(),
		// Better Auth renews a session at most once a day, so this is exact to the day.
		lastActive: session.updatedAt.toISOString(),
		// A name in words, such as "Firefox (Linux)"; the text of the user agent stays here.
		device: deviceName(session.userAgent ?? '') ?? null,
		network: networkHint(session.ipAddress)
	}));
	type Row = (typeof all)[number];

	const state = readTableState(event.url.searchParams, sessionTable);
	const scope = state.filters.scope;
	const columns: Record<string, MemoryColumn<Row>> = {
		device: {
			searchText: (row) => row.device,
			sortValue: (row) => row.device
		},
		network: { searchText: (row) => networkText(row.network) },
		createdAt: { sortValue: (row) => Date.parse(row.createdAt) },
		// The session of this browser counts as the most recent of all.
		lastActive: {
			sortValue: (row) => (row.current ? Number.MAX_SAFE_INTEGER : Date.parse(row.lastActive))
		}
	};
	const page = pageInMemory(all, columns, {
		q: state.q,
		sort: state.view.sort,
		page: state.page,
		pageSize: state.pageSize,
		filters: [(row) => scope === '' || (scope === 'current' ? row.current : !row.current)]
	});

	return {
		timeZone: user.timeZone,
		table: finishView(state, page.total, page.page),
		sessions: page.items,
		/** The sessions that are not this one, whatever the table shows: whether there is something to end. */
		otherCount: all.filter((row) => !row.current).length
	};
}

export type SessionForm = 'end' | 'others';

/** Why an action did nothing. The page says it in words; the code is all that travels. */
export type SessionProblem = 'not_found' | 'invalid_form' | 'failed';

/** What a page learns of an action that worked. */
export interface SessionDone {
	form: SessionForm;
	done: true;
	/** How many sessions were ended. */
	count: number;
}

const statuses: Record<SessionProblem, number> = { not_found: 404, invalid_form: 400, failed: 500 };

function refuse(form: SessionForm, problem: SessionProblem) {
	return fail(statuses[problem], { form, problem });
}

const idSchema = z.string().min(1).max(128);

/**
 * Ends one session of the signed-in person. The id of a session of another
 * person, or one that does not exist, is not found, and the two look the same.
 * Ending the session the request comes from is signing out.
 */
export async function endSessionAction(deps: SessionDeps, event: SettingsEvent) {
	const user = requireUser(event);
	const data = await event.request.formData();
	const id = idSchema.safeParse(data.get('id'));
	if (!id.success) return refuse('end', 'invalid_form');

	const target = (await ownSessions(deps, user.id)).find((session) => session.id === id.data);
	if (target === undefined) return refuse('end', 'not_found');

	if (target.id === event.locals.session?.id) {
		await deps.signOut(event);
		redirect(303, signInPath);
	}
	await deps.auth.api.revokeSession({
		headers: headersWithClientIp(event.request.headers, addressOf(event)),
		body: { token: target.token }
	});
	return { form: 'end', done: true, count: 1 } satisfies SessionDone;
}

/** Ends every session of the signed-in person but the one the request comes from. */
export async function endOtherSessionsAction(deps: SessionDeps, event: SettingsEvent) {
	const user = requireUser(event);
	const current = event.locals.session?.id;
	const others = (await ownSessions(deps, user.id)).filter((session) => session.id !== current);
	if (others.length > 0) {
		await deps.auth.api.revokeOtherSessions({
			headers: headersWithClientIp(event.request.headers, addressOf(event))
		});
	}
	return { form: 'others', done: true, count: others.length } satisfies SessionDone;
}
