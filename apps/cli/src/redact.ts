const hidden = '[hidden]';

/** The passwords that a connection string carries, as they are and as they are written in a URL. */
function passwordsIn(url: string | undefined): string[] {
	if (url === undefined || !URL.canParse(url)) return [];
	const { password } = new URL(url);
	if (password === '') return [];
	return [password, decodeURIComponent(password)];
}

/**
 * Everything in the environment that must never be printed: the secret of the site, the
 * password of the mail server and the passwords in the connection strings. Short values are
 * left out, because replacing them would garble ordinary text.
 */
export function secretsOf(env: Record<string, string | undefined>): string[] {
	const found = [
		env.BETTER_AUTH_SECRET,
		env.SMTP_PASS,
		...passwordsIn(env.DATABASE_URL),
		...passwordsIn(env.REDIS_URL)
	];
	return [
		...new Set(found.filter((value): value is string => value !== undefined && value.length >= 6))
	];
}

/**
 * A function that replaces those secrets in any text. Output goes through it as a last line of
 * defence: no command is meant to print a secret, and none that does can get it out.
 */
export function createRedactor(secrets: readonly string[]): (text: string) => string {
	// The longest first, so that a secret that contains another is replaced as a whole.
	const ordered = [...secrets].sort((a, b) => b.length - a.length);
	return (text) => ordered.reduce((result, secret) => result.split(secret).join(hidden), text);
}
