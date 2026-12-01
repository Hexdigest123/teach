import { MAX_HINT_RUNG, type AnswerType, type ItemSource, type ItemStatus } from './learning';

/**
 * Two types for one item, kept apart on purpose.
 *
 * `ServerItem` is the whole item as the database holds it, key material included: the expected
 * answer, the checker specification, the hidden tests, the hints and the reference solution.
 * `ClientItem` is what a browser may hold before a verdict exists. The only way from one to the
 * other is `toClientItem`, which builds the result field by field from a whitelist. A field that
 * is added to `ServerItem` does not reach the browser until somebody adds it there on purpose.
 *
 * The `visibility` tag makes the two types incompatible for the compiler: a `ServerItem`
 * cannot be passed where a `ClientItem` is wanted, although it has all of its fields.
 *
 * JSON payloads keep the snake_case of the database. Types for code use camelCase.
 */

/** A JSON value. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** An option or a piece, as stored. Only `id` and `text_md` are public; the rest is ignored. */
export interface StoredOption {
	id: string;
	text_md: string;
	[key: string]: unknown;
}

export interface StoredGap {
	id: string;
	/** Present when the gap is filled by choosing; absent when it is typed. */
	options?: StoredOption[];
	[key: string]: unknown;
}

/**
 * The public layout of the answer input, stored in `item.choices`: the options of a choice,
 * the pieces of an ordering, the gaps of a text, the size of a matrix. Which fields apply
 * follows the item's answer type. The key never belongs here; it is in `expected`.
 */
export interface ItemChoices {
	schema_version: number;
	multiple?: boolean;
	options?: StoredOption[];
	pieces?: StoredOption[];
	gaps?: StoredGap[];
	rows?: number;
	cols?: number;
	[key: string]: unknown;
}

/** A test whose input and output the learner sees in the editor. */
export interface StoredVisibleTest {
	name?: string;
	input: Json;
	output: Json;
	[key: string]: unknown;
}

/**
 * Stored in `item.tests` for code items. `hidden` holds the inputs the learner's code is run on
 * and, with them, the reference outputs: it never leaves the server.
 */
export interface ItemTests {
	schema_version: number;
	language?: string;
	entry_points?: string[];
	starter_code?: string;
	visible?: StoredVisibleTest[];
	hidden?: unknown[];
	[key: string]: unknown;
}

/** The expected answer, the checker specification and the like are versioned JSON. */
export interface VersionedJson {
	schema_version: number;
	[key: string]: unknown;
}

/** Names a checker primitive of the verifier and its options. */
export interface CheckerSpec extends VersionedJson {
	primitive?: string;
}

/** Everything about an item that must stay on the server until a verdict exists. */
export interface ItemKey {
	/** The expected answer. Null for items judged by a rubric or by tests. */
	expected: VersionedJson | null;
	checkerSpec: CheckerSpec;
	/** The hint ladder. Each rung reveals more than the one before, so none is public. */
	hints: VersionedJson | null;
	referenceSolutionMd: string | null;
	/**
	 * The worked solution as steps with the principle of each: `{ schema_version, steps: [{
	 * text_md, principle }] }`. Worked examples have it; it reveals the answer like the solution.
	 */
	workedSteps?: VersionedJson | null;
	/** The generator's parameters can reveal the solution. */
	params: VersionedJson;
	/** The hidden tests of a code item. */
	hiddenTests: unknown[];
}

export interface ServerItem {
	readonly visibility: 'server';
	id: string;
	courseId: string;
	templateId: string;
	variantKey: string;
	answerType: AnswerType;
	promptMd: string;
	choices: ItemChoices | null;
	tests: ItemTests | null;
	key: ItemKey;
	source: ItemSource;
	sourceTaskId: string | null;
	heldout: boolean;
	status: ItemStatus;
	expectedSeconds: number;
	skillIds: string[];
}

export interface ClientOption {
	id: string;
	textMd: string;
}

export interface ClientGap {
	id: string;
	/** Present when the gap is filled by choosing. */
	options?: ClientOption[];
}

export interface ClientVisibleTest {
	name?: string;
	input: Json;
	output: Json;
}

/** What the answer input needs to draw itself. */
export type ClientLayout =
	| { kind: 'math' }
	| { kind: 'set' }
	| { kind: 'steps' }
	| { kind: 'matrix'; rows?: number; cols?: number }
	| { kind: 'choice'; multiple: boolean; options: ClientOption[] }
	| { kind: 'ordering'; pieces: ClientOption[] }
	| { kind: 'gaps'; gaps: ClientGap[] }
	| { kind: 'proof' }
	| {
			kind: 'code';
			language: string;
			entryPoints: string[];
			starterCode: string;
			visibleTests: ClientVisibleTest[];
	  };

/**
 * What a browser may see of an item before a verdict exists. No topic: a check shows no skill
 * name, so neither skills nor the template appear here.
 */
export interface ClientItem {
	readonly visibility: 'client';
	id: string;
	answerType: AnswerType;
	promptMd: string;
	layout: ClientLayout;
	expectedSeconds: number;
	/** How many rungs of the ladder exist, not what they say. */
	hintCount: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';

/** An option reduced to the two public fields. Anything else, a correctness flag included, is dropped. */
function options(value: unknown): ClientOption[] {
	if (!Array.isArray(value)) return [];
	const result: ClientOption[] = [];
	for (const entry of value) {
		if (isRecord(entry) && isString(entry.id) && isString(entry.text_md)) {
			result.push({ id: entry.id, textMd: entry.text_md });
		}
	}
	return result;
}

function gaps(value: unknown): ClientGap[] {
	if (!Array.isArray(value)) return [];
	const result: ClientGap[] = [];
	for (const entry of value) {
		if (!isRecord(entry) || !isString(entry.id)) continue;
		const gap: ClientGap = { id: entry.id };
		if (Array.isArray(entry.options)) gap.options = options(entry.options);
		result.push(gap);
	}
	return result;
}

const isSize = (value: unknown): value is number =>
	typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 50;

/** Visible tests, with input and output as JSON copies so that nothing else rides along. */
function visibleTests(value: unknown): ClientVisibleTest[] {
	if (!Array.isArray(value)) return [];
	const result: ClientVisibleTest[] = [];
	for (const entry of value) {
		if (!isRecord(entry) || !('input' in entry) || !('output' in entry)) continue;
		const test: ClientVisibleTest = {
			input: entry.input as Json,
			output: entry.output as Json
		};
		if (isString(entry.name)) test.name = entry.name;
		result.push(test);
	}
	return result;
}

function layoutOf(item: ServerItem): ClientLayout {
	const { choices, tests } = item;
	switch (item.answerType) {
		case 'math':
			return { kind: 'math' };
		case 'set':
			return { kind: 'set' };
		case 'steps':
			return { kind: 'steps' };
		case 'matrix': {
			const layout: ClientLayout = { kind: 'matrix' };
			if (isSize(choices?.rows)) layout.rows = choices.rows;
			if (isSize(choices?.cols)) layout.cols = choices.cols;
			return layout;
		}
		case 'choice':
			return {
				kind: 'choice',
				multiple: choices?.multiple === true,
				options: options(choices?.options)
			};
		case 'ordering':
			return { kind: 'ordering', pieces: options(choices?.pieces) };
		case 'gaps':
			return { kind: 'gaps', gaps: gaps(choices?.gaps) };
		case 'proof':
			return { kind: 'proof' };
		case 'code':
			return {
				kind: 'code',
				language: isString(tests?.language) ? tests.language : 'python',
				entryPoints: Array.isArray(tests?.entry_points) ? tests.entry_points.filter(isString) : [],
				starterCode: isString(tests?.starter_code) ? tests.starter_code : '',
				visibleTests: visibleTests(tests?.visible)
			};
	}
}

/** How many rungs the hint ladder has, read from the `rungs` list of the hints without exposing it. */
function hintCount(hints: VersionedJson | null): number {
	const rungs = hints?.rungs;
	// Rung 4 is the reference solution, which is not a hint text.
	return Array.isArray(rungs) ? Math.min(rungs.length, MAX_HINT_RUNG - 1) : 0;
}

/**
 * The one way to build a `ClientItem`. Every field is named here; nothing is copied by spread or
 * by walking the keys of the server item. Free text that the author wrote for the learner to read
 * (the prompt, the options) is public by design; everything in `ItemKey` is not.
 */
export function toClientItem(item: ServerItem): ClientItem {
	return {
		visibility: 'client',
		id: item.id,
		answerType: item.answerType,
		promptMd: item.promptMd,
		layout: layoutOf(item),
		expectedSeconds: item.expectedSeconds,
		hintCount: hintCount(item.key.hints)
	};
}

/** The fields of a `ClientItem`. A test pins them, so that widening the type is a visible change. */
export const clientItemFields = [
	'visibility',
	'id',
	'answerType',
	'promptMd',
	'layout',
	'expectedSeconds',
	'hintCount'
] as const;
