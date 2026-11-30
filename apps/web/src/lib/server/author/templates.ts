import { error, redirect } from '@sveltejs/kit';
import {
	renderPrompt,
	primitivesByAnswerType,
	type AnswerType,
	type ValidationReport
} from '@teach/core';
import {
	createItemTemplate,
	findItemTemplate,
	listItemTemplates,
	listTemplateSkills,
	queryTemplateTable,
	reviewTemplate,
	updateItemTemplate,
	LearningError,
	type TemplateReview
} from '@teach/db';
import { finishView, readTableState } from '#lib/table-query.ts';
import { isId, requireAuthor, type AuthorDeps, type AuthorEvent } from './access.ts';
import { askedAnswerType, audit, invalid, refused, skillChoices, templateTable } from './common.ts';
import { runTemplateGates } from './gates.ts';
import {
	formValues,
	type FormValues,
	parseSkillChoice,
	parseTemplate,
	skillLinks
} from './parse.ts';
import { templateForm } from './values.ts';

const base = (courseId: string) => `/courses/${courseId}/author/templates`;

/** The list of the parameterised templates of a course. */
export async function loadTemplates(deps: AuthorDeps, event: AuthorEvent, courseId: string) {
	const { user } = await requireAuthor(deps, event, courseId);
	const state = readTableState(event.url.searchParams, templateTable);
	const status = state.filters.status === '' ? undefined : (state.filters.status as never);
	const answerType =
		state.filters.answerType === '' ? undefined : (state.filters.answerType as never);
	let page: Awaited<ReturnType<typeof queryTemplateTable>> | null = null;
	try {
		page = await queryTemplateTable(deps.db, courseId, {
			search: state.q,
			sort: state.sort,
			direction: state.direction,
			page: state.page,
			pageSize: state.pageSize,
			status,
			answerType
		});
	} catch (cause) {
		console.error(
			JSON.stringify({
				level: 'error',
				event: 'template_table_failed',
				reason: cause instanceof Error ? cause.name : 'unknown'
			})
		);
	}
	return {
		courseId,
		timeZone: user.timeZone,
		table: finishView(state, page?.total ?? 0, page?.page ?? 1),
		failed: page === null,
		templates: (page?.items ?? []).map((row) => ({
			...row,
			updatedAt: row.updatedAt.toISOString()
		}))
	};
}

/** The form for a new template, or for an existing one. A new one asks for the answer type first. */
export async function loadTemplateForm(
	deps: AuthorDeps,
	event: AuthorEvent,
	courseId: string,
	templateId: string | null
) {
	await requireAuthor(deps, event, courseId);
	const skills = await skillChoices(deps.db, courseId);
	if (templateId === null) {
		const answerType = askedAnswerType(event.url.searchParams);
		return {
			courseId,
			skills,
			templateId: null,
			answerType,
			values: (answerType === null ? {} : { answerType }) as FormValues,
			primitives: primitiveOptions(answerType)
		};
	}
	const row = await existing(deps, courseId, templateId);
	const links = await listTemplateSkills(deps.db, row.id);
	return {
		courseId,
		skills,
		templateId: row.id,
		answerType: row.answerType,
		values: templateForm(row, links),
		primitives: primitiveOptions(row.answerType)
	};
}

function primitiveOptions(answerType: AnswerType | null): string[] {
	return answerType === null ? [] : [...primitivesByAnswerType[answerType]];
}

async function existing(deps: AuthorDeps, courseId: string, templateId: string | undefined) {
	if (!isId(templateId)) error(404, 'Not found');
	const row = await findItemTemplate(deps.db, templateId);
	if (row === undefined || row.courseId !== courseId || row.generatorCode === null)
		error(404, 'Not found');
	return row;
}

/** Saves a new template or the changes to one, and goes to its page. */
export async function saveTemplateAction(
	deps: AuthorDeps,
	event: AuthorEvent,
	courseId: string,
	templateId: string | null
) {
	await requireAuthor(deps, event, courseId);
	const form = await event.request.formData();
	const values = formValues(form);
	const current = templateId === null ? null : await existing(deps, courseId, templateId);
	const parsed = parseTemplate(form, current?.answerType);
	const skills = await skillChoices(deps.db, courseId);
	const choice = parseSkillChoice(form, new Set(skills.map((skill) => skill.id)));
	if (!parsed.ok || !choice.ok)
		return invalid(
			'template',
			{ ...(parsed.ok ? {} : parsed.problems), ...(choice.ok ? {} : choice.problems) },
			values
		);
	const links = skillLinks(choice.value);
	try {
		let id: string;
		if (current === null) {
			const c = parsed.value.changes;
			const row = await createItemTemplate(deps.db, {
				courseId,
				answerType: c.answerType,
				purpose: c.purpose,
				targetLevel: c.targetLevel,
				promptTemplateMd: c.promptTemplateMd,
				expectedSeconds: c.expectedSeconds,
				generatorCode: c.generatorCode ?? undefined,
				solverCode: c.solverCode ?? undefined,
				paramSchema: c.paramSchema ?? undefined,
				checkerSpec: c.checkerSpec ?? undefined,
				distractors: c.distractors ?? undefined,
				hints: c.hints ?? undefined,
				rubric: c.rubric ?? undefined,
				createdBy: 'user',
				status: 'draft',
				skills: links
			});
			id = row.id;
			await audit(deps, event, 'author.template.create', 'item_template', id);
		} else {
			await updateItemTemplate(deps.db, current.id, parsed.value.changes, links);
			id = current.id;
			await audit(deps, event, 'author.template.update', 'item_template', id);
		}
		redirect(303, `${base(courseId)}/${id}`);
	} catch (cause) {
		if (cause instanceof LearningError) return refused('template', 'skill_unknown', values);
		throw cause;
	}
}

/** The page of one template: the report first, then three variants, then its parts. */
export async function loadTemplate(
	deps: AuthorDeps,
	event: AuthorEvent,
	courseId: string,
	templateId: string
) {
	const { user } = await requireAuthor(deps, event, courseId);
	const row = await existing(deps, courseId, templateId);
	const [links, skills, all] = await Promise.all([
		listTemplateSkills(deps.db, row.id),
		skillChoices(deps.db, courseId),
		listItemTemplates(deps.db, courseId)
	]);
	const report = row.validationReport as ValidationReport | null;
	const queue = all.filter(
		(template) =>
			template.generatorCode !== null &&
			(template.status === 'draft' ||
				template.status === 'validated' ||
				template.status === 'rejected')
	);
	const at = queue.findIndex((template) => template.id === row.id);
	const next = queue.length === 0 ? undefined : queue[(at + 1) % queue.length];
	const names = new Map(skills.map((skill) => [skill.id, skill.name]));
	return {
		courseId,
		timeZone: user.timeZone,
		template: {
			id: row.id,
			status: row.status,
			answerType: row.answerType,
			purpose: row.purpose,
			targetLevel: row.targetLevel,
			expectedSeconds: row.expectedSeconds,
			promptTemplateMd: row.promptTemplateMd,
			generatorCode: row.generatorCode,
			solverCode: row.solverCode,
			checkerSpec: row.checkerSpec,
			paramSchema: row.paramSchema,
			distractors: row.distractors,
			hints: row.hints,
			rubric: row.rubric,
			updatedAt: row.updatedAt.toISOString()
		},
		skills: links.map((link) => ({ name: names.get(link.skillId) ?? '', role: link.role })),
		report,
		variants: (report?.samples ?? []).map((sample) => ({
			seed: sample.seed,
			prompt: renderPrompt(row.promptTemplateMd, sample.params),
			params: sample.params,
			answer: sample.answer
		})),
		nextId: next !== undefined && next.id !== row.id ? next.id : null
	};
}

/** Runs the gates and stores the report. A person asks for it and waits. */
export async function runGatesAction(
	deps: AuthorDeps,
	event: AuthorEvent,
	courseId: string,
	templateId: string
) {
	await requireAuthor(deps, event, courseId);
	await existing(deps, courseId, templateId);
	const outcome = await runTemplateGates(deps, courseId, templateId);
	if (outcome.kind === 'not_found') return refused('gates', 'not_found');
	if (outcome.kind === 'stale') return refused('gates', 'stale');
	await audit(deps, event, 'author.template.gates', 'item_template', templateId, {
		overall: outcome.report.overall,
		gates: outcome.report.gates.map((gate) => `${gate.id}:${gate.status}`)
	});
	return { form: 'gates', done: true as const, overall: outcome.report.overall };
}

const reviewAudit = {
	approve: 'author.template.approve',
	reject: 'author.template.reject',
	retire: 'author.template.retire'
} as const;

/** Approve, reject or retire. Approval needs a report that passed: only the gates set `validated`. */
export async function reviewTemplateAction(
	deps: AuthorDeps,
	event: AuthorEvent,
	courseId: string,
	templateId: string,
	action: TemplateReview
) {
	const { user } = await requireAuthor(deps, event, courseId);
	await existing(deps, courseId, templateId);
	const row = await reviewTemplate(deps.db, templateId, action);
	if (row === undefined)
		return refused('review', action === 'approve' ? 'not_validated' : 'wrong_status');
	await audit(deps, event, reviewAudit[action], 'item_template', templateId);
	if (action === 'approve')
		await deps.afterApprove?.({ courseId, templateIds: [templateId], userId: user.id });
	return { form: 'review', done: true as const, action };
}
