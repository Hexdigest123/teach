import { dev } from '$app/env';

/** What went wrong, as far as the person looking at the page needs to tell apart. */
export type ErrorKind =
	'signed-out' | 'forbidden' | 'not-found' | 'too-many' | 'unavailable' | 'failed';

/** What the page offers: sign in, go to the start page, or load the page again. */
export type ErrorAction = 'sign-in' | 'home' | 'retry';

const kinds: Readonly<Record<number, ErrorKind>> = {
	401: 'signed-out',
	403: 'forbidden',
	404: 'not-found',
	429: 'too-many',
	503: 'unavailable'
};

const actions: Readonly<Record<ErrorKind, ErrorAction>> = {
	'signed-out': 'sign-in',
	forbidden: 'home',
	'not-found': 'home',
	'too-many': 'retry',
	unavailable: 'retry',
	failed: 'retry'
};

/** The kind of error a status stands for. Any status that has no line of its own is `failed`. */
export function errorKind(status: number): ErrorKind {
	return kinds[status] ?? 'failed';
}

/** The one thing the page offers for an error of this kind. */
export function errorAction(kind: ErrorKind): ErrorAction {
	return actions[kind];
}

/**
 * The words the server gave to an error, for the technical details of the
 * page. They are meant for the log and sometimes name what is behind a
 * refusal, so a running site never shows them; only the development server does.
 */
export function technicalMessage(message: string | undefined, development: boolean = dev): string {
	return development && message ? message : '';
}
