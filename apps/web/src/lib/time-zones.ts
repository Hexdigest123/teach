/**
 * The IANA name of a time zone as the runtime writes it, such as
 * `Europe/Berlin` for `europe/berlin`, or undefined when it knows no such zone.
 */
export function canonicalTimeZone(name: string): string | undefined {
	try {
		return new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone;
	} catch {
		return undefined;
	}
}

/**
 * The zones a person can pick, sorted: what the runtime lists, and UTC, which
 * the list leaves out although it is every new account's zone.
 */
export function timeZoneNames(): string[] {
	const names = Intl.supportedValuesOf('timeZone');
	return names.includes('UTC') ? names : ['UTC', ...names];
}

/** The time zone of the device the code runs on, or undefined when it does not say. */
export function deviceTimeZone(): string | undefined {
	return canonicalTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
}
