/**
 * The name of the product. "teach" is a working name that has not been
 * confirmed. The interface reads it from here; the mails (packages/mail) and
 * the relying-party name of the passkeys (server/auth/config.ts) still carry
 * their own copy and change with it.
 */
export const brandName = 'teach';

/** The title of a page: its own title first, then the product. */
export function pageTitle(title: string): string {
	return `${title} · ${brandName}`;
}
