/** How long a passkey assertion or an email code proves that it is the person, for sensitive actions. */
export const STEP_UP_MINUTES = 10;

/** The `code` of the 403 that a server action or endpoint answers when a person has to confirm it is them. */
export const STEP_UP_REQUIRED = 'step_up_required';

/** Whether an error from an enhanced form or a request is the answer that asks for a step-up. */
export function isStepUpRequired(error: unknown): boolean {
	return (
		typeof error === 'object' &&
		error !== null &&
		'code' in error &&
		error.code === STEP_UP_REQUIRED
	);
}
