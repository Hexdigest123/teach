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

/** Why a display name was not accepted. */
export type DisplayNameProblem = 'missing' | 'too_long' | 'invalid_characters';

/**
 * Checks a display name as a person typed it. A name that passes comes back as
 * it is stored: Unicode in normal form C and without space at either end.
 * Otherwise the problem says what is wrong: nothing visible is left, it is
 * longer than DISPLAY_NAME_MAX_LENGTH characters, or it holds a control
 * character.
 */
export function checkDisplayName(
	raw: string
): { name: string; problem?: undefined } | { name?: undefined; problem: DisplayNameProblem } {
	const name = raw.normalize('NFC').trim();
	if (name.replace(invisible, '') === '') return { problem: 'missing' };
	if (forbiddenInName.test(name)) return { problem: 'invalid_characters' };
	if ([...name].length > DISPLAY_NAME_MAX_LENGTH) return { problem: 'too_long' };
	return { name };
}

/** The display name as it is stored, or undefined when it is not acceptable; see checkDisplayName. */
export function normaliseDisplayName(raw: string): string | undefined {
	return checkDisplayName(raw).name;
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
