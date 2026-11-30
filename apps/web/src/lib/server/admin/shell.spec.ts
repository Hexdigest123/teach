import { isHttpError, isRedirect } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import { accessFor } from '../auth/access.ts';
import type { GuardEvent } from '../auth/guard.ts';
import type { SessionUser } from '../auth/types.ts';
import { load as layoutLoad } from '../../../routes/admin/+layout.server.ts';
import { load as indexLoad } from '../../../routes/admin/+page.server.ts';
import { load as invitationsLoad } from '../../../routes/admin/invitations/+page.server.ts';

const member: SessionUser = {
	id: '1',
	email: 'member@example.org',
	name: '',
	role: 'member',
	locale: 'de',
	timeZone: 'UTC'
};
const admin: SessionUser = { ...member, id: '2', email: 'admin@example.org', role: 'admin' };

function eventFor(user: SessionUser | null) {
	return {
		locals: { theme: 'system', user, session: null },
		url: new URL('http://localhost:5173/admin'),
		request: new Request('http://localhost:5173/admin'),
		isDataRequest: false
	} satisfies GuardEvent;
}

/** What a load throws, or undefined when it returns. */
function thrownBy(run: () => unknown): unknown {
	try {
		run();
	} catch (thrown) {
		return thrown;
	}
	return undefined;
}

// The loads of the route types take more of the event than the guard reads; the
// guard is all they use here.
type Load = (event: never) => unknown;
const loads: Record<string, Load> = {
	'the layout': layoutLoad as Load,
	'the index': indexLoad as Load,
	'the invitations page': invitationsLoad as Load
};

describe('the admin area', () => {
	it.each(['/admin', '/admin/invitations'])('lists %s for admins only', (route) => {
		expect(accessFor(route)).toBe('admin');
	});

	describe.each(Object.entries(loads))('%s', (_, load) => {
		const run = (user: SessionUser | null) => () => load(eventFor(user) as never);

		it('sends a person who is not signed in to the sign-in page', () => {
			const thrown = thrownBy(run(null));
			expect(isRedirect(thrown) && thrown.location).toMatch(/^\/sign-in/);
		});

		it('refuses a member with 403', () => {
			const thrown = thrownBy(run(member));
			expect(isHttpError(thrown) && thrown.status).toBe(403);
		});
	});

	it('serves an admin the layout and the invitations page', () => {
		expect(thrownBy(() => layoutLoad(eventFor(admin) as never))).toBeUndefined();
		expect(thrownBy(() => invitationsLoad(eventFor(admin) as never))).toBeUndefined();
	});

	it('opens on the invitations for an admin', () => {
		const thrown = thrownBy(() => indexLoad(eventFor(admin) as never));
		expect(isRedirect(thrown) && thrown.location).toBe('/admin/invitations');
	});
});
