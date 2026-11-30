import { getContext, setContext } from 'svelte';

/**
 * What a Field tells the control inside it, so that the label, the hint and
 * the error are tied to the control without the screen wiring any ids. The
 * members are read when the control renders, so they follow the Field.
 */
export interface FieldContext {
	/** The id the label points at. */
	readonly id: string;
	/** The ids of the hint and the error that are shown, and of anything the screen added. */
	readonly describedby: string | undefined;
	readonly invalid: boolean;
}

const key = Symbol('field');

export function setFieldContext(context: FieldContext): void {
	setContext(key, context);
}

/** The Field around the control, or undefined when the control stands alone. */
export function getFieldContext(): FieldContext | undefined {
	return getContext<FieldContext | undefined>(key);
}

/** A list of ids for aria-describedby: those that exist, separated by spaces, or nothing. */
export function joinIds(...ids: (string | false | null | undefined)[]): string | undefined {
	const present = ids.filter((id): id is string => typeof id === 'string' && id !== '');
	return present.length === 0 ? undefined : present.join(' ');
}
