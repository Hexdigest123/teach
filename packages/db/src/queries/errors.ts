/** The name of the constraint a failed statement violated, if any. */
export function violatedConstraint(error: unknown): string | undefined {
	// Drizzle wraps the error of the driver and keeps it as the cause.
	for (let current = error; current instanceof Error; current = current.cause) {
		if ('constraint' in current && typeof current.constraint === 'string') {
			return current.constraint;
		}
	}
	return undefined;
}
