/** What a person may do across the whole instance. Course roles are separate. */
export const userRoles = ['admin', 'member'] as const;
export type UserRole = (typeof userRoles)[number];

/** The languages of the interface and of mail. German is the base locale. */
export const locales = ['de', 'en'] as const;
export type Locale = (typeof locales)[number];

/** The course roles an invitation can grant. A course owner is its creator. */
export const invitationCourseRoles = ['editor', 'learner'] as const;
export type InvitationCourseRole = (typeof invitationCourseRoles)[number];

/** Whether the name is an IANA time zone that the runtime knows, such as Europe/Berlin. */
export function isTimeZone(name: string): boolean {
	try {
		new Intl.DateTimeFormat('en', { timeZone: name });
		return true;
	} catch {
		return false;
	}
}
