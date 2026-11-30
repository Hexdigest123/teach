/** The roles in a course that may open the authoring screens: the owner and the editors. */
export const authoringRoles = ['owner', 'editor'] as const;
export type AuthoringRole = (typeof authoringRoles)[number];

export function canAuthor(role: string | null | undefined): role is AuthoringRole {
	return role === 'owner' || role === 'editor';
}
