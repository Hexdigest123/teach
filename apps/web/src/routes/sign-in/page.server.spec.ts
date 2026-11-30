import { isRedirect } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import type { SessionUser } from '#lib/server/auth/types.ts';
import { codeAttempts, codeValidMinutes } from '#lib/server/auth/rate-limit.ts';
import { load } from './+page.server.ts';

const member: SessionUser = {
	id: '1',
	email: 'member@example.org',
	name: '',
	role: 'member',
	locale: 'de',
	timeZone: 'UTC'
};

/** What the load returns, or the place it redirects to. */
function open(user: SessionUser | null, redirectTo?: string): unknown {
	const url = new URL('http://localhost:5173/sign-in');
	if (redirectTo !== undefined) url.searchParams.set('redirectTo', redirectTo);
	try {
		return (load as (event: unknown) => unknown)({
			locals: { theme: 'system', user, session: null },
			url
		});
	} catch (thrown) {
		if (!isRedirect(thrown)) throw thrown;
		return { redirect: thrown.location, status: thrown.status };
	}
}

describe('the load of the sign-in page', () => {
	it('shows the page to someone who is signed out, with the limits it tells about', () => {
		expect(open(null)).toEqual({ redirectTo: '/', codeAttempts, codeValidMinutes });
		expect(codeAttempts).toBe(5);
		expect(codeValidMinutes).toBe(10);
	});

	it('keeps a place on this site as the place to go to', () => {
		expect(open(null, '/courses/1?tab=skills')).toMatchObject({
			redirectTo: '/courses/1?tab=skills'
		});
	});

	it('ignores a place on another site, in every form that browsers read as one', () => {
		for (const target of [
			'https://evil.example/',
			'//evil.example',
			'/\\evil.example',
			'javascript:alert(1)',
			'/ok\nHost: evil.example',
			'evil.example'
		]) {
			expect(open(null, target), target).toMatchObject({ redirectTo: '/' });
		}
	});

	it('does not send people back to the sign-in page itself', () => {
		expect(open(null, '/sign-in')).toMatchObject({ redirectTo: '/' });
		expect(open(null, '/sign-in?redirectTo=%2Fsign-in')).toMatchObject({ redirectTo: '/' });
	});

	it('sends someone who is signed in on, to the place they asked for or to the start', () => {
		expect(open(member)).toEqual({ redirect: '/', status: 303 });
		expect(open(member, '/settings')).toEqual({ redirect: '/settings', status: 303 });
		expect(open(member, 'https://evil.example/')).toEqual({ redirect: '/', status: 303 });
		expect(open(member, '/sign-in')).toEqual({ redirect: '/', status: 303 });
	});
});
