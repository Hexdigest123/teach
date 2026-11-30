import { m } from '#lib/paraglide/messages.js';
import type { ActionProblem, FormFailure } from '#lib/server/author/common.ts';
import type { FieldProblem } from '#lib/server/author/parse.ts';

/** What the forms of the authoring screens say about a field, in words. */
export const fieldProblemText: Record<FieldProblem, () => string> = {
	required: () => m.author_problem_required(),
	too_long: () => m.author_problem_too_long(),
	invalid_json: () => m.author_problem_invalid_json(),
	not_an_object: () => m.author_problem_not_an_object(),
	not_a_list: () => m.author_problem_not_a_list(),
	invalid_number: () => m.author_problem_invalid_number(),
	unknown_value: () => m.author_problem_unknown_value(),
	invalid_name: () => m.author_problem_invalid_name(),
	duplicate: () => m.author_problem_duplicate(),
	reserved_key: () => m.author_problem_reserved_key()
};

/** What a refused action says. */
export const refusalText: Record<ActionProblem, () => string> = {
	not_found: () => m.author_refusal_not_found(),
	not_validated: () => m.author_refusal_not_validated(),
	stale: () => m.author_refusal_stale(),
	has_attempts: () => m.author_refusal_has_attempts(),
	slug_taken: () => m.author_refusal_slug_taken(),
	checker_invalid: () => m.author_refusal_checker_invalid(),
	unavailable: () => m.author_refusal_unavailable(),
	skill_unknown: () => m.author_refusal_skill_unknown(),
	wrong_status: () => m.author_refusal_wrong_status()
};

export type FormResult = Partial<FormFailure> & { refusal?: ActionProblem; done?: boolean };

/** The text of the problem of one field, or null. */
export function problemOf(form: FormResult | null | undefined, name: string): string | null {
	const code = form?.problems?.[name];
	return code === undefined ? null : fieldProblemText[code]();
}

type Values = Record<string, string | string[]> | undefined;

/** The text of a field as it was sent or stored. */
export function textOf(values: Values, name: string): string {
	const value = values?.[name];
	return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

export function listOf(values: Values, name: string): string[] {
	const value = values?.[name];
	return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

/**
 * How many rows a list of fields (`name_0`, `name_1`, ...) has to show: those that are filled,
 * one more to fill in, and at least `least`.
 */
export function rowCount(values: Values, name: string, least = 2, most = 24): number {
	let filled = 0;
	for (let index = 0; index < most; index += 1) {
		if (textOf(values, `${name}_${index}`) !== '') filled = index + 1;
	}
	return Math.min(most, Math.max(least, filled + 1));
}
