/** Millionths of a dollar: the unit the call log and the budgets count in. */
const MICRO = 1_000_000;

/**
 * A cost for a table: dollars, with the cents and, for amounts under a cent, enough digits
 * that a few small calls do not read as nothing.
 */
export function formatCost(microUsd: number, locale: string): string {
	const dollars = microUsd / MICRO;
	const digits = microUsd === 0 || microUsd >= MICRO / 100 ? 2 : 4;
	return new Intl.NumberFormat(locale, {
		style: 'currency',
		currency: 'USD',
		minimumFractionDigits: digits,
		maximumFractionDigits: digits
	}).format(dollars);
}

export function formatCount(value: number, locale: string): string {
	return new Intl.NumberFormat(locale).format(value);
}

/** How much of a limit is used, as a whole percent that stays at 100 or above once it is reached. */
export function percentOf(spent: number, limit: number): number {
	if (limit <= 0) return spent > 0 ? 100 : 0;
	return Math.floor((spent / limit) * 100);
}
