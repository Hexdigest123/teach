import { error, redirect } from '@sveltejs/kit';
import {
	primitivesByAnswerType,
	toClientItem,
	type AnswerType,
	type ClientItem,
	type Json
} from '@teach/core';
import {
	LearningError,
	createManualItem,
	findItemTemplate,
	findServerItem,
	listItemSkillLinks,
	queryItemTable,
	reviewManualItem,
	updateManualItem,
	type ItemReview
} from '@teach/db';
import { finishView, readTableState } from '#lib/table-query.ts';
import { isId, requireAuthor, type AuthorDeps, type AuthorEvent } from './access.ts';
import { askedAnswerType, audit, invalid, itemTable, refused, skillChoices } from './common.ts';
import { formValues, type FormValues, parseItem, parseSkillChoice, skillLinks } from './parse.ts';
import { verifierSpec } from './ports.ts';
import { itemForm } from './values.ts';

const base = (courseId: string) => `/courses/${courseId}/author/items`;

export async function loadItems(deps: AuthorDeps, event: AuthorEvent, courseId: string) {
	const { user } = await requireAuthor(deps, event, courseId);
	const state = readTableState(event.url.searchParams, itemTable);
	const status = state.filters.status === '' ? undefined : (state.filters.status as never);
	const answerType =
		state.filters.answerType === '' ? undefined : (state.filters.answerType as never);
	let page: Awaited<ReturnType<typeof queryItemTable>> | null = null;
	try {
		page = await queryItemTable(deps.db, courseId, {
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
				event: 'item_table_failed',
				reason: cause instanceof Error ? cause.name : 'unknown'
			})
		);
	}
	return {
		courseId,
		timeZone: user.timeZone,
		table: finishView(state, page?.total ?? 0, page?.page ?? 1),
		failed: page === null,
		items: (page?.items ?? []).map((row) => ({ ...row, updatedAt: row.updatedAt.toISOString() }))
	};
}

async function existing(deps: AuthorDeps, courseId: string, itemId: string | undefined) {
	if (!isId(itemId)) error(404, 'Not found');
	const item = await findServerItem(deps.db, itemId);
	if (item === undefined || item.courseId !== courseId || item.source !== 'manual')
		error(404, 'Not found');
	return item;
}

function primitiveOptions(answerType: AnswerType | null): string[] {
	return answerType === null ? [] : [...primitivesByAnswerType[answerType]];
}

/** The form of an item. A new one asks for the answer type first; an existing one keeps its own. */
export async function loadItemForm(
	deps: AuthorDeps,
	event: AuthorEvent,
	courseId: string,
	itemId: string | null
) {
	await requireAuthor(deps, event, courseId);
	const skills = await skillChoices(deps.db, courseId);
	if (itemId === null) {
		const answerType = askedAnswerType(event.url.searchParams);
		return {
			courseId,
			skills,
			itemId: null,
			status: null,
			answerType,
			values: (answerType === null ? {} : { answerType }) as FormValues,
			primitives: primitiveOptions(answerType),
			preview: null as ClientItem | null
		};
	}
	const item = await existing(deps, courseId, itemId);
	const [links, template] = await Promise.all([
		listItemSkillLinks(deps.db, item.id),
		findItemTemplate(deps.db, item.templateId)
	]);
	return {
		courseId,
		skills,
		itemId: item.id,
		status: item.status,
		answerType: item.answerType,
		values: itemForm(item, links, template?.purpose ?? 'check', template?.targetLevel ?? 'apply'),
		primitives: primitiveOptions(item.answerType),
		preview: toClientItem(item)
	};
}

export async function saveItemAction(
	deps: AuthorDeps,
	event: AuthorEvent,
	courseId: string,
	itemId: string | null
) {
	await requireAuthor(deps, event, courseId);
	const form = await event.request.formData();
	const values = formValues(form);
	const current = itemId === null ? null : await existing(deps, courseId, itemId);
	const parsed = parseItem(form, current?.answerType);
	const skills = await skillChoices(deps.db, courseId);
	const choice = parseSkillChoice(form, new Set(skills.map((skill) => skill.id)));
	if (!parsed.ok || !choice.ok)
		return invalid(
			'item',
			{ ...(parsed.ok ? {} : parsed.problems), ...(choice.ok ? {} : choice.problems) },
			values
		);
	const links = skillLinks(choice.value);
	try {
		let id: string;
		if (current === null) {
			const created = await createManualItem(deps.db, {
				courseId,
				answerType: parsed.value.answerType,
				purpose: parsed.value.purpose,
				targetLevel: parsed.value.targetLevel,
				promptMd: parsed.value.changes.promptMd,
				checkerSpec: parsed.value.changes.checkerSpec,
				expected: parsed.value.changes.expected,
				referenceSolutionMd: parsed.value.changes.referenceSolutionMd,
				hints: parsed.value.changes.hints,
				choices: parsed.value.changes.choices,
				tests: parsed.value.changes.tests,
				expectedSeconds: parsed.value.changes.expectedSeconds,
				skills: links
			});
			id = created.itemId;
			await audit(deps, event, 'author.item.create', 'item', id);
		} else {
			await updateManualItem(deps.db, current.id, parsed.value.changes, links);
			id = current.id;
			await audit(deps, event, 'author.item.update', 'item', id);
		}
		redirect(303, `${base(courseId)}/${id}`);
	} catch (cause) {
		if (cause instanceof LearningError) {
			return refused(
				'item',
				cause.code === 'has_attempts' ? 'has_attempts' : 'skill_unknown',
				values
			);
		}
		throw cause;
	}
}

/** Primitives whose `expected` is itself an answer of the primitive: the key must be accepted. */
const keyIsAnswer = new Set([
	'number',
	'probability',
	'expression',
	'function',
	'number_set',
	'expression_set',
	'set_equal',
	'interval',
	'matrix',
	'span',
	'choice',
	'ordering',
	'distribution'
]);

/**
 * Activates a draft, or retires an item. An item goes live only when its checker specification
 * is valid and, where the key is an answer of its own kind, the verifier accepts the key.
 */
export async function reviewItemAction(
	deps: AuthorDeps,
	event: AuthorEvent,
	courseId: string,
	itemId: string,
	action: ItemReview
) {
	await requireAuthor(deps, event, courseId);
	const item = await existing(deps, courseId, itemId);
	if (action === 'activate') {
		const ports = await deps.gatePorts();
		const spec = item.key.checkerSpec;
		const parsed = ports.schemas.parseChecker(verifierSpec(spec));
		if (!parsed.ok) return refused('item_review', 'checker_invalid');
		const key = spec['expected'] as Json | undefined;
		if (key !== undefined && keyIsAnswer.has(spec.primitive ?? '')) {
			try {
				const verdict = await ports.verifier.check(spec, key);
				if (
					verdict.verdict === 'inconclusive' &&
					['timeout', 'busy', 'internal_error'].includes(verdict.reason ?? '')
				)
					return refused('item_review', 'unavailable');
				if (verdict.verdict !== 'correct') return refused('item_review', 'checker_invalid');
			} catch {
				return refused('item_review', 'unavailable');
			}
		}
	}
	const changed = await reviewManualItem(deps.db, itemId, action);
	if (!changed) return refused('item_review', 'wrong_status');
	await audit(deps, event, `author.item.${action}`, 'item', itemId);
	return { form: 'item_review', done: true as const, action };
}
