import type { ServerItem } from '@teach/core';
import type { ItemTemplate, Skill, SkillLink } from '@teach/db';
import type { FormValues } from './parse.ts';

/** The fields of the forms filled from what is stored, in the names the forms use. */

const pretty = (value: unknown): string => JSON.stringify(value, null, 2);

function skillValues(links: readonly SkillLink[]): Filled {
	return {
		primarySkill: links.find((link) => link.role === 'primary')?.skillId ?? '',
		secondarySkill: links.filter((link) => link.role === 'secondary').map((link) => link.skillId)
	};
}

type Filled = FormValues;

/** Hints are `{ rung, text_md }` objects, or texts in the order of the rungs in older rows. */
function fillHints(fields: Filled, rungs: unknown[] | undefined) {
	(rungs ?? []).forEach((entry, index) => {
		if (typeof entry === 'string') fields[`hint_${index + 1}`] = entry;
		else {
			const { rung, text_md } = (entry ?? {}) as { rung?: unknown; text_md?: unknown };
			if (typeof rung === 'number' && typeof text_md === 'string') fields[`hint_${rung}`] = text_md;
		}
	});
}

function checkerFields(spec: unknown): Filled {
	if (typeof spec !== 'object' || spec === null) return {};
	const { primitive, ...rest } = spec as Record<string, unknown>;
	const options = Object.fromEntries(
		Object.entries(rest).filter(([name]) => name !== 'schema_version')
	);
	return {
		checkerPrimitive: typeof primitive === 'string' ? primitive : '',
		checkerOptions: Object.keys(options).length === 0 ? '' : pretty(options)
	};
}

export function skillForm(row: Skill): Filled {
	return {
		name: row.name,
		slug: row.slug,
		descriptionMd: row.descriptionMd,
		kind: row.kind,
		targetLevel: row.targetLevel,
		examWeight: String(Math.round(row.examWeight * 1000) / 10),
		status: row.status
	};
}

export function templateForm(row: ItemTemplate, links: readonly SkillLink[]): Filled {
	const fields: Filled = {
		answerType: row.answerType,
		purpose: row.purpose,
		targetLevel: row.targetLevel,
		expectedSeconds: String(row.expectedSeconds),
		promptTemplateMd: row.promptTemplateMd,
		generatorCode: row.generatorCode ?? '',
		solverCode: row.solverCode ?? '',
		...checkerFields(row.checkerSpec),
		...skillValues(links)
	};
	const params =
		(row.paramSchema as { params?: Record<string, { type?: string }> } | null)?.params ?? {};
	Object.entries(params).forEach(([name, definition], index) => {
		fields[`paramName_${index}`] = name;
		fields[`paramType_${index}`] = definition.type ?? '';
	});
	const items =
		(row.distractors as { items?: { misconception?: string; solver?: string }[] } | null)?.items ??
		[];
	items.forEach((item, index) => {
		fields[`distractorMisconception_${index}`] = item.misconception ?? '';
		fields[`distractorSolver_${index}`] = item.solver ?? '';
	});
	const hints = row.hints as { rungs?: unknown[]; solution_md?: string } | null;
	fillHints(fields, hints?.rungs);
	fields['solutionMd'] = hints?.solution_md ?? '';
	fields['rubricMd'] = (row.rubric as { criteria_md?: string } | null)?.criteria_md ?? '';
	return fields;
}

export function itemForm(
	row: ServerItem,
	links: readonly SkillLink[],
	purpose: string,
	level: string
): Filled {
	const fields: Filled = {
		answerType: row.answerType,
		purpose,
		targetLevel: level,
		expectedSeconds: String(row.expectedSeconds),
		promptMd: row.promptMd,
		referenceSolutionMd: row.key.referenceSolutionMd ?? '',
		...checkerFields(row.key.checkerSpec),
		...skillValues(links)
	};
	fillHints(fields, (row.key.hints as { rungs?: unknown[] } | null)?.rungs);
	const choices = row.choices;
	if (choices) {
		const listed = row.answerType === 'ordering' ? choices.pieces : choices.options;
		const prefix = row.answerType === 'ordering' ? 'piece' : 'option';
		(listed ?? []).forEach((entry, index) => {
			fields[`${prefix}Id_${index}`] = entry.id;
			fields[`${prefix}Text_${index}`] = entry.text_md;
		});
		if (choices.multiple) fields['multiple'] = 'on';
		if (choices.rows !== undefined) fields['matrixRows'] = String(choices.rows);
		if (choices.cols !== undefined) fields['matrixCols'] = String(choices.cols);
		if (choices.gaps !== undefined) fields['gapsJson'] = pretty(choices.gaps);
	}
	const tests = row.tests;
	if (tests) {
		fields['entryPoints'] = (tests.entry_points ?? []).join(', ');
		fields['starterCode'] = tests.starter_code ?? '';
		fields['visibleTests'] = pretty(tests.visible ?? []);
		fields['hiddenTests'] = pretty(tests.hidden ?? []);
	}
	return fields;
}
