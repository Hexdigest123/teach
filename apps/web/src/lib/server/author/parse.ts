import {
	answerTypes,
	paramTypes,
	primitivesByAnswerType,
	skillKinds,
	skillStatuses,
	targetLevels,
	templatePurposes,
	type AnswerType,
	type CheckerSpec,
	type ItemChoices,
	type ItemTests,
	type Json,
	type ParamType,
	type SkillKind,
	type SkillStatus,
	type TargetLevel,
	type TemplatePurpose,
	type VersionedJson
} from '@teach/core';
import type { ManualItemChanges, SkillChanges, TemplateChanges } from '@teach/db';

/**
 * Reading the forms of the authoring screens. A form that cannot be read comes back with one
 * problem per field, as a code; the page says it in words. Nothing here judges whether a
 * template is good: a draft may be unfinished, and the gates say what is wrong with it.
 */

export type FieldProblem =
	| 'required'
	| 'too_long'
	| 'invalid_json'
	| 'not_an_object'
	| 'not_a_list'
	| 'invalid_number'
	| 'unknown_value'
	| 'invalid_name'
	| 'duplicate'
	| 'reserved_key';

export type Problems = Record<string, FieldProblem>;
export type Parsed<T> = { ok: true; value: T } | { ok: false; problems: Problems };

/** Every text field of the form as it was sent, to fill the form again after a problem. */
export type FormValues = Record<string, string | string[]>;

export const limits = {
	name: 200,
	slug: 80,
	short: 2000,
	markdown: 20_000,
	code: 20_000,
	json: 20_000
} as const;

const rows = 24;

class Reader {
	readonly problems: Problems = {};
	constructor(private readonly form: FormData) {}

	raw(name: string): string {
		const value = this.form.get(name);
		return typeof value === 'string' ? value.replace(/\r\n/g, '\n') : '';
	}

	all(name: string): string[] {
		return this.form.getAll(name).filter((value): value is string => typeof value === 'string');
	}

	/** Trimmed text. Longer than `max` is a problem. */
	text(name: string, max: number, options: { required?: boolean } = {}): string {
		const value = this.raw(name).trim();
		if (value === '' && options.required) this.problems[name] = 'required';
		else if (value.length > max) this.problems[name] = 'too_long';
		return value;
	}

	/** Text that keeps its line breaks and its indentation, for code. */
	block(name: string, max: number): string {
		const value = this.raw(name).replace(/\s+$/, '');
		if (value.length > max) this.problems[name] = 'too_long';
		return value;
	}

	choice<T extends string>(name: string, allowed: readonly T[], fallback?: T): T {
		const value = this.raw(name).trim();
		if (value === '' && fallback !== undefined) return fallback;
		if ((allowed as readonly string[]).includes(value)) return value as T;
		this.problems[name] = value === '' ? 'required' : 'unknown_value';
		return allowed[0]!;
	}

	integer(name: string, min: number, max: number, fallback: number): number {
		const value = this.raw(name).trim();
		if (value === '') return fallback;
		const number = Number(value);
		if (!Number.isInteger(number) || number < min || number > max) {
			this.problems[name] = 'invalid_number';
			return fallback;
		}
		return number;
	}

	json(name: string): Json | undefined {
		const value = this.raw(name).trim();
		if (value === '') return undefined;
		if (value.length > limits.json) {
			this.problems[name] = 'too_long';
			return undefined;
		}
		try {
			return JSON.parse(value) as Json;
		} catch {
			this.problems[name] = 'invalid_json';
			return undefined;
		}
	}

	object(name: string): Record<string, Json> | undefined {
		const value = this.json(name);
		if (value === undefined) return undefined;
		if (typeof value !== 'object' || value === null || Array.isArray(value)) {
			this.problems[name] = 'not_an_object';
			return undefined;
		}
		return value;
	}

	list(name: string): Json[] | undefined {
		const value = this.json(name);
		if (value === undefined) return undefined;
		if (!Array.isArray(value)) {
			this.problems[name] = 'not_a_list';
			return undefined;
		}
		return value;
	}
}

/** The text fields of a form as they were sent. */
export function formValues(form: FormData): FormValues {
	const values: FormValues = {};
	for (const [name, value] of form.entries()) {
		if (typeof value !== 'string') continue;
		const before = values[name];
		if (before === undefined) values[name] = value;
		else values[name] = [...(Array.isArray(before) ? before : [before]), value];
	}
	return values;
}

function done<T>(reader: Reader, value: T): Parsed<T> {
	return Object.keys(reader.problems).length > 0
		? { ok: false, problems: reader.problems }
		: { ok: true, value };
}

export function slugify(text: string): string {
	return text
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/ß/g, 'ss')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, limits.slug)
		.replace(/-+$/, '');
}

const slugPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// Skills

export function parseSkill(form: FormData): Parsed<Required<Omit<SkillChanges, never>>> {
	const reader = new Reader(form);
	const name = reader.text('name', limits.name, { required: true });
	let slug = reader.text('slug', limits.slug);
	if (slug === '') slug = slugify(name);
	if (slug === '' || !slugPattern.test(slug)) reader.problems['slug'] ??= 'invalid_name';
	const percent = reader.raw('examWeight').trim();
	let examWeight = 0;
	if (percent !== '') {
		const number = Number(percent.replace(',', '.'));
		if (!Number.isFinite(number) || number < 0 || number > 100)
			reader.problems['examWeight'] = 'invalid_number';
		else examWeight = number / 100;
	}
	return done(reader, {
		slug,
		name,
		descriptionMd: reader.block('descriptionMd', limits.markdown),
		kind: reader.choice<SkillKind>('kind', skillKinds, 'procedural'),
		targetLevel: reader.choice<TargetLevel>('targetLevel', targetLevels, 'apply'),
		examWeight,
		status: reader.choice<SkillStatus>('status', skillStatuses, 'draft')
	});
}

// Skills of a template or an item

export interface SkillChoice {
	primary: string | null;
	secondary: string[];
}

export function parseSkillChoice(form: FormData, known: ReadonlySet<string>): Parsed<SkillChoice> {
	const reader = new Reader(form);
	const primary = reader.raw('primarySkill').trim();
	if (primary !== '' && !known.has(primary)) reader.problems['primarySkill'] = 'unknown_value';
	const secondary = [...new Set(reader.all('secondarySkill').map((id) => id.trim()))].filter(
		(id) => id !== '' && id !== primary
	);
	if (secondary.some((id) => !known.has(id))) reader.problems['secondarySkill'] = 'unknown_value';
	return done(reader, { primary: primary === '' ? null : primary, secondary });
}

export function skillLinks(choice: SkillChoice) {
	return [
		...(choice.primary === null ? [] : [{ skillId: choice.primary, role: 'primary' as const }]),
		...choice.secondary.map((skillId) => ({ skillId, role: 'secondary' as const }))
	];
}

// The checker

const paramName = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const everyPrimitive = [...new Set(Object.values(primitivesByAnswerType).flat())];

function readChecker(reader: Reader): CheckerSpec | null {
	const primitive = reader.raw('checkerPrimitive').trim();
	const options = reader.object('checkerOptions') ?? {};
	if (primitive === '') {
		reader.problems['checkerPrimitive'] = 'required';
		return null;
	}
	if (!everyPrimitive.includes(primitive)) {
		reader.problems['checkerPrimitive'] = 'unknown_value';
		return null;
	}
	if ('primitive' in options || 'schema_version' in options) {
		reader.problems['checkerOptions'] = 'reserved_key';
		return null;
	}
	return { schema_version: 1, primitive, ...options } as CheckerSpec;
}

function rowsOf(reader: Reader, ...names: string[]): Record<string, string>[] {
	const out: Record<string, string>[] = [];
	for (let index = 0; index < rows; index += 1) {
		const row = Object.fromEntries(names.map((name) => [name, reader.raw(`${name}_${index}`)]));
		if (names.every((name) => row[name]!.trim() === '')) continue;
		out.push({ ...row, index: String(index) });
	}
	return out;
}

// Templates

export interface TemplateInput {
	answerType: AnswerType;
	changes: Required<
		Pick<
			TemplateChanges,
			| 'answerType'
			| 'purpose'
			| 'targetLevel'
			| 'promptTemplateMd'
			| 'expectedSeconds'
			| 'generatorCode'
			| 'solverCode'
			| 'paramSchema'
			| 'checkerSpec'
			| 'distractors'
			| 'hints'
			| 'rubric'
		>
	>;
}

export function parseTemplate(form: FormData, fixedType?: AnswerType): Parsed<TemplateInput> {
	const reader = new Reader(form);
	const answerType = fixedType ?? reader.choice<AnswerType>('answerType', answerTypes);
	const promptTemplateMd = reader.block('promptTemplateMd', limits.markdown);
	if (promptTemplateMd.trim() === '') reader.problems['promptTemplateMd'] = 'required';

	const params: Record<string, { type: ParamType }> = {};
	for (const row of rowsOf(reader, 'paramName', 'paramType')) {
		const key = `paramName_${row['index']}`;
		const name = row['paramName']!.trim();
		if (!paramName.test(name)) reader.problems[key] = 'invalid_name';
		else if (name in params) reader.problems[key] = 'duplicate';
		const type = row['paramType']!.trim();
		if (!(paramTypes as readonly string[]).includes(type))
			reader.problems[`paramType_${row['index']}`] = type === '' ? 'required' : 'unknown_value';
		else params[name] = { type: type as ParamType };
	}

	const items: { misconception: string; solver: string }[] = [];
	for (const row of rowsOf(reader, 'distractorMisconception', 'distractorSolver')) {
		const misconception = row['distractorMisconception']!.trim();
		const solver = row['distractorSolver']!.replace(/\s+$/, '');
		if (misconception === '')
			reader.problems[`distractorMisconception_${row['index']}`] = 'required';
		if (solver.trim() === '') reader.problems[`distractorSolver_${row['index']}`] = 'required';
		if (misconception.length > limits.name)
			reader.problems[`distractorMisconception_${row['index']}`] = 'too_long';
		if (solver.length > limits.code)
			reader.problems[`distractorSolver_${row['index']}`] = 'too_long';
		items.push({ misconception, solver });
	}

	const rungs = [1, 2, 3].map((rung) => reader.text(`hint_${rung}`, limits.short));
	const solutionMd = reader.block('solutionMd', limits.markdown);
	const rubric = reader.block('rubricMd', limits.markdown);
	const generator = reader.block('generatorCode', limits.code);
	const solver = reader.block('solverCode', limits.code);
	const checkerSpec = readChecker(reader);

	return done(reader, {
		answerType,
		changes: {
			answerType,
			purpose: reader.choice<TemplatePurpose>('purpose', templatePurposes, 'check'),
			targetLevel: reader.choice<TargetLevel>('targetLevel', targetLevels, 'apply'),
			promptTemplateMd,
			expectedSeconds: reader.integer('expectedSeconds', 5, 7200, 120),
			generatorCode: generator,
			solverCode: solver,
			paramSchema: { schema_version: 1, params },
			checkerSpec: checkerSpec as CheckerSpec,
			distractors: { schema_version: 1, items },
			hints:
				rungs.some((rung) => rung !== '') || solutionMd !== ''
					? {
							schema_version: 1,
							rungs: rungs.filter((rung) => rung !== ''),
							solution_md: solutionMd
						}
					: null,
			rubric: rubric === '' ? null : { schema_version: 1, criteria_md: rubric }
		}
	});
}

// Hand-written items

export interface ItemInput {
	answerType: AnswerType;
	changes: Required<
		Pick<
			ManualItemChanges,
			| 'answerType'
			| 'promptMd'
			| 'checkerSpec'
			| 'expected'
			| 'referenceSolutionMd'
			| 'hints'
			| 'choices'
			| 'tests'
			| 'expectedSeconds'
		>
	>;
	purpose: TemplatePurpose;
	targetLevel: TargetLevel;
}

function readOptions(reader: Reader, name: 'option' | 'piece'): { id: string; text_md: string }[] {
	const out: { id: string; text_md: string }[] = [];
	const seen = new Set<string>();
	for (const row of rowsOf(reader, `${name}Id`, `${name}Text`)) {
		const id = row[`${name}Id`]!.trim();
		const text = row[`${name}Text`]!.trim();
		if (id === '' || id.length > 64)
			reader.problems[`${name}Id_${row['index']}`] = id === '' ? 'required' : 'too_long';
		else if (seen.has(id)) reader.problems[`${name}Id_${row['index']}`] = 'duplicate';
		if (text === '') reader.problems[`${name}Text_${row['index']}`] = 'required';
		if (text.length > limits.short) reader.problems[`${name}Text_${row['index']}`] = 'too_long';
		seen.add(id);
		out.push({ id, text_md: text });
	}
	return out;
}

function readLayout(
	reader: Reader,
	answerType: AnswerType
): { choices: ItemChoices | null; tests: ItemTests | null } {
	switch (answerType) {
		case 'choice': {
			const options = readOptions(reader, 'option');
			if (options.length < 2) reader.problems['optionId_0'] ??= 'required';
			return {
				choices: { schema_version: 1, multiple: reader.raw('multiple') === 'on', options },
				tests: null
			};
		}
		case 'ordering': {
			const pieces = readOptions(reader, 'piece');
			if (pieces.length < 2) reader.problems['pieceId_0'] ??= 'required';
			return { choices: { schema_version: 1, pieces }, tests: null };
		}
		case 'matrix': {
			const rowsCount = reader.integer('matrixRows', 1, 12, 0);
			const cols = reader.integer('matrixCols', 1, 12, 0);
			return {
				choices: {
					schema_version: 1,
					...(rowsCount > 0 ? { rows: rowsCount } : {}),
					...(cols > 0 ? { cols } : {})
				},
				tests: null
			};
		}
		case 'gaps': {
			const gaps = reader.list('gapsJson');
			if (gaps === undefined && reader.problems['gapsJson'] === undefined)
				reader.problems['gapsJson'] = 'required';
			return {
				choices: { schema_version: 1, gaps: (gaps ?? []) as ItemChoices['gaps'] },
				tests: null
			};
		}
		case 'code': {
			const visible = reader.list('visibleTests') ?? [];
			const hidden = reader.list('hiddenTests') ?? [];
			return {
				choices: null,
				tests: {
					schema_version: 1,
					language: 'python',
					entry_points: reader
						.text('entryPoints', limits.short)
						.split(',')
						.map((entry) => entry.trim())
						.filter((entry) => entry !== ''),
					starter_code: reader.block('starterCode', limits.code),
					visible: visible as ItemTests['visible'],
					hidden
				}
			};
		}
		default:
			return { choices: null, tests: null };
	}
}

export function parseItem(form: FormData, fixedType?: AnswerType): Parsed<ItemInput> {
	const reader = new Reader(form);
	const answerType = fixedType ?? reader.choice<AnswerType>('answerType', answerTypes);
	const promptMd = reader.block('promptMd', limits.markdown);
	if (promptMd.trim() === '') reader.problems['promptMd'] = 'required';
	const checkerSpec = readChecker(reader);
	const solution = reader.block('referenceSolutionMd', limits.markdown);
	const rungs = [1, 2, 3].map((rung) => reader.text(`hint_${rung}`, limits.short));
	const { choices, tests } = readLayout(reader, answerType);
	const expected = checkerSpec?.['expected'] as Json | undefined;
	return done(reader, {
		answerType,
		purpose: reader.choice<TemplatePurpose>('purpose', templatePurposes, 'check'),
		targetLevel: reader.choice<TargetLevel>('targetLevel', targetLevels, 'apply'),
		changes: {
			answerType,
			promptMd,
			checkerSpec: checkerSpec as CheckerSpec,
			expected:
				expected === undefined ? null : ({ schema_version: 1, value: expected } as VersionedJson),
			referenceSolutionMd: solution === '' ? null : solution,
			hints: rungs.some((rung) => rung !== '')
				? { schema_version: 1, rungs: rungs.filter((r) => r !== '') }
				: null,
			choices,
			tests,
			expectedSeconds: reader.integer('expectedSeconds', 5, 7200, 120)
		}
	});
}
