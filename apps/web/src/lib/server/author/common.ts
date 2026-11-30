import {
	answerTypes,
	skillKinds,
	skillStatuses,
	templateStatuses,
	itemStatuses,
	type AnswerType
} from '@teach/core';
import { itemSorts, listSkills, recordAudit, skillSorts, templateSorts, type Db } from '@teach/db';
import { fail } from '@sveltejs/kit';
import type { TableSpec } from '#lib/table-query.ts';
import type { AuthorDeps, AuthorEvent } from './access.ts';
import type { FieldProblem, FormValues, Problems } from './parse.ts';

export const skillTable = {
	sorts: skillSorts,
	defaultSort: { column: 'slug', direction: 'asc' },
	defaultPageSize: 25,
	searchLength: 80,
	filters: {
		status: (value: string) => skillStatuses.find((status) => status === value),
		kind: (value: string) => skillKinds.find((kind) => kind === value)
	}
} as const satisfies TableSpec<(typeof skillSorts)[number], 'status' | 'kind'>;

export const templateTable = {
	sorts: templateSorts,
	defaultSort: { column: 'updatedAt', direction: 'desc' },
	defaultPageSize: 25,
	searchLength: 80,
	filters: {
		status: (value: string) => templateStatuses.find((status) => status === value),
		answerType: (value: string) => answerTypes.find((type) => type === value)
	}
} as const satisfies TableSpec<(typeof templateSorts)[number], 'status' | 'answerType'>;

export const itemTable = {
	sorts: itemSorts,
	defaultSort: { column: 'updatedAt', direction: 'desc' },
	defaultPageSize: 25,
	searchLength: 80,
	filters: {
		status: (value: string) => itemStatuses.find((status) => status === value),
		answerType: (value: string) => answerTypes.find((type) => type === value)
	}
} as const satisfies TableSpec<(typeof itemSorts)[number], 'status' | 'answerType'>;

/** The skills of a course, for the choices of a template or an item. */
export async function skillChoices(db: Db, courseId: string) {
	const skills = await listSkills(db, courseId);
	return skills
		.filter((skill) => skill.status !== 'retired')
		.map((skill) => ({ id: skill.id, name: skill.name, slug: skill.slug }));
}

/** Reads the answer type that the new-item and new-template screens ask for in the address. */
export function askedAnswerType(search: URLSearchParams): AnswerType | null {
	const value = search.get('type');
	return answerTypes.find((type) => type === value) ?? null;
}

export interface FormFailure {
	form: string;
	problems: Problems;
	values: FormValues;
}

export function invalid(form: string, problems: Problems, values: FormValues) {
	return fail(400, { form, problems, values } satisfies FormFailure);
}

/** A refusal that has nothing to do with a single field. */
export type ActionProblem =
	| 'not_found'
	| 'not_validated'
	| 'stale'
	| 'has_attempts'
	| 'slug_taken'
	| 'checker_invalid'
	| 'unavailable'
	| 'skill_unknown'
	| 'wrong_status';

const statusOf: Record<ActionProblem, number> = {
	not_found: 404,
	not_validated: 409,
	stale: 409,
	has_attempts: 409,
	slug_taken: 409,
	checker_invalid: 422,
	unavailable: 503,
	skill_unknown: 400,
	wrong_status: 409
};

export function refused(form: string, problem: ActionProblem, values?: FormValues) {
	return fail(statusOf[problem], { form, refusal: problem, ...(values ? { values } : {}) });
}

export type { FieldProblem };

/** An entry of the audit log. Never the text of a template or an answer. */
export async function audit(
	deps: AuthorDeps,
	event: AuthorEvent,
	action: string,
	entityType: string,
	entityId: string,
	detail: Record<string, unknown> = {}
): Promise<void> {
	const actor = deps.actorOf(event);
	await recordAudit(deps.db, {
		actorId: actor.id,
		ipHash: actor.ipHash,
		action,
		entityType,
		entityId,
		detail
	});
}
