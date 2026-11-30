import type { Locale, UserRole } from '@teach/core';

/** The signed-in person, as `event.locals` and the layouts see them. */
export interface SessionUser {
	id: string;
	email: string;
	name: string;
	role: UserRole;
	locale: Locale;
	timeZone: string;
}

export interface SessionInfo {
	id: string;
	expiresAt: Date;
}
