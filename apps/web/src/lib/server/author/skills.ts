import { error, redirect } from '@sveltejs/kit';
import {
	createSkill,
	findSkill,
	querySkillTable,
	updateSkill,
	violatedConstraint,
	type Skill
} from '@teach/db';
import { finishView, readTableState } from '#lib/table-query.ts';
import { isId, requireAuthor, type AuthorDeps, type AuthorEvent } from './access.ts';
import { audit, invalid, refused, skillTable } from './common.ts';
import { formValues, parseSkill } from './parse.ts';
import { skillForm } from './values.ts';

const base = (courseId: string) => `/courses/${courseId}/author/skills`;

export async function loadSkills(deps: AuthorDeps, event: AuthorEvent, courseId: string) {
	await requireAuthor(deps, event, courseId);
	const state = readTableState(event.url.searchParams, skillTable);
	const status = state.filters.status === '' ? undefined : (state.filters.status as never);
	const kind = state.filters.kind === '' ? undefined : (state.filters.kind as never);
	let page: Awaited<ReturnType<typeof querySkillTable>> | null = null;
	try {
		page = await querySkillTable(deps.db, courseId, {
			search: state.q,
			sort: state.sort,
			direction: state.direction,
			page: state.page,
			pageSize: state.pageSize,
			status,
			kind
		});
	} catch (cause) {
		console.error(
			JSON.stringify({
				level: 'error',
				event: 'skill_table_failed',
				reason: cause instanceof Error ? cause.name : 'unknown'
			})
		);
	}
	return {
		courseId,
		table: finishView(state, page?.total ?? 0, page?.page ?? 1),
		failed: page === null,
		skills: page?.items ?? []
	};
}

async function existing(
	deps: AuthorDeps,
	courseId: string,
	skillId: string | undefined
): Promise<Skill> {
	if (!isId(skillId)) error(404, 'Not found');
	const row = await findSkill(deps.db, skillId);
	if (row === undefined || row.courseId !== courseId) error(404, 'Not found');
	return row;
}

export async function loadSkillForm(
	deps: AuthorDeps,
	event: AuthorEvent,
	courseId: string,
	skillId: string | null
) {
	await requireAuthor(deps, event, courseId);
	if (skillId === null) return { courseId, skillId: null, values: {} };
	const row = await existing(deps, courseId, skillId);
	return { courseId, skillId: row.id, values: skillForm(row) };
}

export async function saveSkillAction(
	deps: AuthorDeps,
	event: AuthorEvent,
	courseId: string,
	skillId: string | null
) {
	await requireAuthor(deps, event, courseId);
	const form = await event.request.formData();
	const values = formValues(form);
	const current = skillId === null ? null : await existing(deps, courseId, skillId);
	const parsed = parseSkill(form);
	if (!parsed.ok) return invalid('skill', parsed.problems, values);
	try {
		let id: string;
		if (current === null) {
			const row = await createSkill(deps.db, { courseId, ...parsed.value });
			id = row.id;
			await audit(deps, event, 'author.skill.create', 'skill', id);
		} else {
			await updateSkill(deps.db, current.id, parsed.value);
			id = current.id;
			await audit(deps, event, 'author.skill.update', 'skill', id);
		}
		redirect(303, base(courseId));
	} catch (cause) {
		if (violatedConstraint(cause) === 'skill_course_slug_unique')
			return refused('skill', 'slug_taken', values);
		throw cause;
	}
}
