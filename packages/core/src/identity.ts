/** What a person may do across the whole instance. Course roles are separate. */
export const userRoles = ['admin', 'member'] as const;
export type UserRole = (typeof userRoles)[number];

/** The languages of the interface and of mail. German is the base locale. */
export const locales = ['de', 'en'] as const;
export type Locale = (typeof locales)[number];

/** The course roles an invitation can grant. A course owner is its creator. */
export const invitationCourseRoles = ['editor', 'learner'] as const;
export type InvitationCourseRole = (typeof invitationCourseRoles)[number];

/** The longest display name, counted in characters as a person sees them: code points. */
export const DISPLAY_NAME_MAX_LENGTH = 60;

// Control characters, line and paragraph separators, and the characters that
// turn the direction of text around, which can make one name read as another.
const forbiddenInName = /[\p{Cc}\p{Zl}\p{Zp}‪-‮⁦-⁩]/u;

// Spaces and invisible format characters, which show nothing on their own.
const invisible = /[\p{Z}\p{Cf}]/gu;

/**
 * The display name as it is stored: Unicode in normal form C and without
 * space at either end. Undefined when nothing visible is left, when it is
 * longer than DISPLAY_NAME_MAX_LENGTH characters, or when it holds a control
 * character.
 */
export function normaliseDisplayName(raw: string): string | undefined {
	const name = raw.normalize('NFC').trim();
	if (name.replace(invisible, '') === '' || forbiddenInName.test(name)) return undefined;
	return [...name].length > DISPLAY_NAME_MAX_LENGTH ? undefined : name;
}

/** Whether the name is an IANA time zone that the runtime knows, such as Europe/Berlin. */
export function isTimeZone(name: string): boolean {
	try {
		new Intl.DateTimeFormat('en', { timeZone: name });
		return true;
	} catch {
		return false;
	}
}
