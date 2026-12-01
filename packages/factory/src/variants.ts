import {
	CASE_ENTRY,
	buildProgram,
	formatMath,
	readDistractors,
	renderPrompt,
	resolveChecker,
	stableJson,
	type CaseOutput,
	type CheckerSpec,
	type GatePorts,
	type ItemChoices,
	type Json,
	type VersionedJson
} from '@teach/core';
import {
	existingVariants,
	findItemTemplate,
	insertVariants,
	type ItemTemplate,
	type NewVariant
} from '@teach/db';
import type { FactoryContext } from './context';

/** A skill is supplied with this many approved check variants per template (docs/06). */
export const DEFAULT_VARIANTS = 8;
/** Seeds that the first variants of a template draw from. They differ from the gates' seeds. */
const FIRST_SEED = 1000;
const LIMITS = { wallSeconds: 60, callSeconds: 10 };
const ROUNDS = 4;
const CONCURRENCY = 4;

const keyOf = (seed: number) => `s${seed}`;
const seedOf = (key: string): number | undefined => {
	const match = /^s(\d+)$/.exec(key);
	return match ? Number(match[1]) : undefined;
};

/** `options`, `pieces` or `gaps` of the parameters are the public layout of a choice, ordering or gap item. */
export function choicesFromParams(answerType: string, params: Json): ItemChoices | null {
	if (typeof params !== 'object' || params === null || Array.isArray(params)) return null;
	const named = params as Record<string, Json>;
	const list = (value: Json | undefined) =>
		Array.isArray(value)
			? value.flatMap((entry) => {
					const { id, text_md } = (entry ?? {}) as { id?: Json; text_md?: Json };
					return typeof id === 'string' && typeof text_md === 'string' ? [{ id, text_md }] : [];
				})
			: [];
	if (answerType === 'choice') {
		const options = list(named['options']);
		return options.length >= 2
			? { schema_version: 1, multiple: named['multiple'] === true, options }
			: null;
	}
	if (answerType === 'ordering') {
		const pieces = list(named['pieces']);
		return pieces.length >= 2 ? { schema_version: 1, pieces } : null;
	}
	if (answerType === 'gaps') {
		const gaps = Array.isArray(named['gaps'])
			? named['gaps'].flatMap((gap) => {
					const { id, options } = (gap ?? {}) as { id?: Json; options?: Json };
					return typeof id === 'string' ? [{ id, options: list(options) }] : [];
				})
			: [];
		return gaps.length >= 1 ? { schema_version: 1, gaps } : null;
	}
	return null;
}

/**
 * The hints of a template as the hint ladder reads them, `{ rung, text_md }` with rung 1 to 3.
 * A template written before hints were objects holds a list of texts: the n-th is rung n.
 */
export function hintRungsOf(hints: unknown): { rung: number; text_md: string }[] {
	const rungs = (hints as { rungs?: unknown } | null)?.rungs;
	if (!Array.isArray(rungs)) return [];
	return rungs.flatMap((entry: unknown, index) => {
		if (typeof entry === 'string') return [{ rung: index + 1, text_md: entry }];
		const { rung, text_md } = (entry ?? {}) as { rung?: unknown; text_md?: unknown };
		return typeof rung === 'number' && typeof text_md === 'string' ? [{ rung, text_md }] : [];
	});
}

/** The worked steps of a template for one set of parameters, or null when it has none. */
export function renderSteps(
	workedSteps: unknown,
	params: Json,
	answer: Json
): VersionedJson | null {
	const steps = (workedSteps as { steps?: unknown } | null)?.steps;
	if (!Array.isArray(steps)) return null;
	const rendered = steps.flatMap((entry: unknown) => {
		const { text_md, principle } = (entry ?? {}) as { text_md?: unknown; principle?: unknown };
		return typeof text_md === 'string' && typeof principle === 'string'
			? [{ text_md: renderWith(text_md, params, answer), principle }]
			: [];
	});
	return rendered.length === 0 ? null : { schema_version: 1, steps: rendered };
}

/**
 * The options of a choice item with the misconception each wrong option stands for. A wrong-answer
 * solver of the template names a misconception of the skill's catalogue (`misconception_id` in
 * the template's distractors, in the order the program runs them); the option it picks for this
 * draw carries that id, which the diagnosis records when the option is chosen with confidence.
 * An option that is part of the right answer is never tagged, and the first tag wins.
 */
export function tagMisconceptions(
	choices: ItemChoices | null,
	distractors: unknown,
	outputs: CaseOutput['distractors'],
	answer: Json
): ItemChoices | null {
	if (choices?.options === undefined) return choices;
	const items = (distractors as { items?: unknown } | null)?.items;
	if (!Array.isArray(items)) return choices;
	const ids = (value: Json | undefined): string[] =>
		(Array.isArray(value) ? value : [value]).flatMap((entry) =>
			typeof entry === 'string' ? [entry] : []
		);
	const right = new Set(ids(answer));
	const tags = new Map<string, string>();
	outputs.forEach((output, index) => {
		const misconception = (items[index] as { misconception_id?: unknown } | undefined)
			?.misconception_id;
		if (typeof misconception !== 'string' || misconception === '') return;
		for (const picked of ids(output.answer))
			if (!right.has(picked) && !tags.has(picked)) tags.set(picked, misconception);
	});
	if (tags.size === 0) return choices;
	return {
		...choices,
		options: choices.options.map((option) => {
			const tag = tags.get(option.id);
			return tag === undefined || option.misconception_id !== undefined
				? option
				: { ...option, misconception_id: tag };
		})
	};
}

/** The text of a template for one set of parameters: `{{answer}}` is the solver's answer. */
export function renderWith(text: string, params: Json, answer: Json): string {
	const named =
		typeof params === 'object' && params !== null && !Array.isArray(params) ? params : {};
	return renderPrompt(text, { ...named, answer: formatMath(answer) });
}

export interface VariantReport {
	templateId: string;
	/** Variants that were stored by this call. */
	created: number;
	/** Seeds whose parameters made a wrong answer equal to the right one (docs/06 G5). */
	degenerate: number;
	/** Seeds that gave a task that exists already, or one that did not run. */
	duplicate: number;
	failed: number;
	/** How many variants the template has after the call. */
	total: number;
}

interface Drawn {
	seed: number;
	output: CaseOutput;
	spec: CheckerSpec;
}

async function mapLimit<T, R>(items: readonly T[], fn: (item: T) => Promise<R>): Promise<R[]> {
	const out = new Array<R>(items.length);
	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
			while (next < items.length) {
				const index = next++;
				out[index] = await fn(items[index]!);
			}
		})
	);
	return out;
}

/** True when a wrong answer of the template is accepted for this draw: the set is degenerate. */
async function isDegenerate(ports: GatePorts, draw: Drawn): Promise<boolean> {
	for (const distractor of draw.output.distractors) {
		if (distractor.answer === undefined) continue;
		if (stableJson(distractor.answer) === stableJson(draw.output.answer)) return true;
		const outcome = await ports.verifier.check(draw.spec, distractor.answer);
		if (outcome.verdict === 'correct') return true;
	}
	return false;
}

/**
 * Makes variants of an approved template until it has `target` (docs/06, stage 9, and the top-up
 * a learner who runs low triggers). Parameter sets are sampled from seeds that came after those
 * used before; each is run in the runner, a set for which a wrong answer would be accepted is
 * dropped as degenerate, a task whose text exists already is dropped as a duplicate, and what
 * is left is stored as frozen, active items. Repeating the call with the same target changes
 * nothing, and a variant that was answered is never rewritten.
 */
export async function generateVariants(
	ctx: FactoryContext,
	templateId: string,
	target: number = DEFAULT_VARIANTS
): Promise<VariantReport | undefined> {
	const row: ItemTemplate | undefined = await findItemTemplate(ctx.db, templateId);
	if (row === undefined || row.courseId !== ctx.courseId) return undefined;
	const report: VariantReport = {
		templateId,
		created: 0,
		degenerate: 0,
		duplicate: 0,
		failed: 0,
		total: 0
	};
	const have = await existingVariants(ctx.db, templateId);
	report.total = have.length;
	// Only an approved check, practice, probe or worked-example template makes items.
	if (
		row.status !== 'approved' ||
		row.generatorCode === null ||
		row.solverCode === null ||
		row.checkerSpec === null
	)
		return report;

	const texts = new Set(have.map((variant) => variant.promptMd));
	let nextSeed =
		Math.max(FIRST_SEED - 1, ...have.flatMap((variant) => seedOf(variant.variantKey) ?? [])) + 1;
	const program = buildProgram({
		generator: row.generatorCode,
		solver: row.solverCode,
		distractors: readDistractors(row.distractors) ?? []
	});

	for (let round = 0; round < ROUNDS && report.total < target; round += 1) {
		const missing = target - report.total;
		const seeds = Array.from({ length: Math.min(60, missing * 2 + 2) }, () => nextSeed++);
		const batch = await ctx.ports.runner.runCases(program, CASE_ENTRY, seeds, LIMITS);
		const drawn: Drawn[] = [];
		seeds.forEach((seed, index) => {
			const call = batch.results[index];
			if (call === undefined || !call.ok) {
				report.failed += 1;
				return;
			}
			try {
				const output = JSON.parse(call.value) as CaseOutput;
				drawn.push({
					seed,
					output,
					spec: resolveChecker(row.checkerSpec as CheckerSpec, output.params, output.answer)
				});
			} catch {
				report.failed += 1;
			}
		});
		const verdicts = await mapLimit(drawn, (draw) => isDegenerate(ctx.ports, draw));
		const fresh: NewVariant[] = [];
		drawn.forEach((draw, index) => {
			if (report.total + fresh.length >= target) return;
			if (verdicts[index]) {
				report.degenerate += 1;
				return;
			}
			const promptMd = renderPrompt(row.promptTemplateMd, draw.output.params);
			if (texts.has(promptMd)) {
				report.duplicate += 1;
				return;
			}
			texts.add(promptMd);
			const rungs = hintRungsOf(row.hints);
			fresh.push({
				variantKey: keyOf(draw.seed),
				answerType: row.answerType,
				// `kind` beside the values: practice alternates conceptual and procedural tasks by it.
				params: {
					schema_version: 1,
					values: draw.output.params,
					...(row.taskKind === null ? {} : { kind: row.taskKind })
				},
				promptMd,
				expected: { schema_version: 1, answer: draw.output.answer },
				checkerSpec: draw.spec,
				referenceSolutionMd:
					row.solutionTemplateMd === null
						? null
						: renderWith(row.solutionTemplateMd, draw.output.params, draw.output.answer),
				hints:
					rungs.length > 0
						? {
								schema_version: 1,
								rungs: rungs.map(({ rung, text_md }) => ({
									rung,
									text_md: renderWith(text_md, draw.output.params, draw.output.answer)
								}))
							}
						: null,
				workedSteps: renderSteps(row.workedSteps, draw.output.params, draw.output.answer),
				choices: tagMisconceptions(
					choicesFromParams(row.answerType, draw.output.params),
					row.distractors,
					draw.output.distractors,
					draw.output.answer
				),
				expectedSeconds: row.expectedSeconds
			});
		});
		const stored = await insertVariants(ctx.db, row, fresh);
		report.created += stored;
		report.total += stored;
		if (fresh.length === 0 && drawn.length === 0) break;
	}
	return report;
}
