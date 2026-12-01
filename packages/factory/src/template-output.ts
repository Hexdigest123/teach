import {
	answerTypes,
	targetLevels,
	taskKinds,
	type AnswerType,
	type CheckerSpec,
	type SkillKind,
	type TargetLevel,
	type TaskKind,
	type VersionedJson
} from '@teach/core';
import type { FactoryMisconception } from '@teach/db';

/** What `factory.template` returns, as the schema of the prompt has it. */
export interface TemplateOutput {
	answer_type: string;
	target_level: string;
	prompt_template_md: string;
	params: { name: string; type: string }[];
	generator_code: string;
	solver_code: string;
	checker_primitive: string;
	checker_options_json: string;
	distractors: { misconception_id: string; solver_code: string }[];
	hints: string[];
	solution_template_md: string;
	worked_steps: { text_md: string; principle: string }[];
	task_kind: string;
	expected_seconds: number;
}

export interface DraftTemplate {
	answerType: AnswerType;
	targetLevel: TargetLevel;
	promptTemplateMd: string;
	paramSchema: VersionedJson;
	generatorCode: string;
	solverCode: string;
	checkerSpec: CheckerSpec | null;
	distractors: VersionedJson;
	hints: VersionedJson | null;
	solutionTemplateMd: string;
	/** `{ schema_version, steps: [{ text_md, principle }] }`, or null without at least two steps. */
	workedSteps: VersionedJson | null;
	/** Conceptual or procedural: what the model said, else the skill's kind, else by answer type. */
	taskKind: TaskKind;
	expectedSeconds: number;
	/** Wrong-answer solvers that named a misconception that is not in the catalogue, and were left out. */
	droppedDistractors: number;
}

export type ReadResult = { ok: true; draft: DraftTemplate } | { ok: false; reason: string };

/** Answer types that ask to decide or arrange rather than to compute. */
const choosingTypes: readonly AnswerType[] = ['choice', 'gaps', 'ordering'];

/** For each primitive that has them, the generator parameters that hold what the learner picks from. */
const listParameters: Readonly<Record<string, readonly string[]>> = {
	choice: ['options', 'multi', 'multiple'],
	ordering: ['pieces'],
	gaps: ['gaps']
};

/**
 * The kind of the tasks of a template: what the model said when it is one of the two, else the
 * kind of the skill when that is one of them, else conceptual for choosing tasks and procedural
 * for the rest.
 */
export function taskKindOf(
	said: string,
	skillKind: SkillKind | undefined,
	answerType: AnswerType
): TaskKind {
	const named = taskKinds.find((kind) => kind === said.trim().toLowerCase());
	if (named !== undefined) return named;
	const fromSkill = taskKinds.find((kind) => kind === skillKind);
	if (fromSkill !== undefined) return fromSkill;
	return choosingTypes.includes(answerType) ? 'conceptual' : 'procedural';
}

export const MIN_SECONDS = 20;
export const MAX_SECONDS = 900;

/**
 * Turns what the model wrote into the columns of a template. Only what the database cannot hold
 * is refused here (an answer type that does not exist, a code task, which has no solver of this
 * kind); every other fault is stored and found by the gates, which say which gate failed on
 * which input. A wrong-answer solver must name a misconception of the catalogue: one that
 * names another is dropped, so that every distractor stands for a catalogued misconception.
 */
export function readTemplateOutput(
	output: TemplateOutput,
	context: {
		skillLevel: TargetLevel;
		misconceptions: readonly FactoryMisconception[];
		skillKind?: SkillKind;
	}
): ReadResult {
	const answerType = answerTypes.find((type) => type === output.answer_type);
	if (answerType === undefined)
		return { ok: false, reason: `unknown answer type "${output.answer_type}"` };
	if (answerType === 'code')
		return { ok: false, reason: 'code tasks have a reference implementation, not a solver' };

	let checkerSpec: CheckerSpec | null = null;
	try {
		const options: unknown = JSON.parse(output.checker_options_json.trim() || '{}');
		if (typeof options === 'object' && options !== null && !Array.isArray(options)) {
			const kept = { ...(options as Record<string, unknown>) };
			// The options, pieces and gaps of these tasks are parameters of the generator. Models
			// repeat them among the checker's options, where the checker has no use for them and
			// its schema refuses the whole template.
			for (const key of listParameters[output.checker_primitive] ?? []) delete kept[key];
			checkerSpec = { ...kept, schema_version: 1, primitive: output.checker_primitive };
		}
	} catch {
		// The gates report a missing checker.
	}

	const byId = new Map(context.misconceptions.map((entry) => [entry.id, entry]));
	const seen = new Set<string>();
	const items: { misconception: string; misconception_id: string; solver: string }[] = [];
	let dropped = 0;
	for (const entry of output.distractors) {
		const known = byId.get(entry.misconception_id);
		if (known === undefined || seen.has(known.id)) {
			dropped += 1;
			continue;
		}
		seen.add(known.id);
		items.push({
			misconception: known.label,
			misconception_id: known.id,
			solver: entry.solver_code
		});
	}

	// The hint ladder reads `{ rung, text_md }`: the n-th hint is rung n, from 1 to 3.
	const rungs = output.hints
		.map((hint) => hint.trim())
		.filter((hint) => hint !== '')
		.slice(0, 3)
		.map((text_md, index) => ({ rung: index + 1, text_md }));
	// A worked example is read step by step: each step names the principle that justifies it.
	const steps = (output.worked_steps ?? [])
		.map((step) => ({ text_md: step.text_md.trim(), principle: step.principle.trim() }))
		.filter((step) => step.text_md !== '' && step.principle !== '');
	const seconds = Math.round(output.expected_seconds);
	return {
		ok: true,
		draft: {
			answerType,
			targetLevel:
				targetLevels.find((level) => level === output.target_level) ?? context.skillLevel,
			promptTemplateMd: output.prompt_template_md,
			paramSchema: {
				schema_version: 1,
				params: Object.fromEntries(output.params.map((param) => [param.name, { type: param.type }]))
			},
			generatorCode: output.generator_code,
			solverCode: output.solver_code,
			checkerSpec,
			distractors: { schema_version: 1, items },
			hints: rungs.length === 0 ? null : { schema_version: 1, rungs },
			solutionTemplateMd: output.solution_template_md,
			workedSteps: steps.length < 2 ? null : { schema_version: 1, steps },
			taskKind: taskKindOf(output.task_kind, context.skillKind, answerType),
			expectedSeconds: Math.min(
				MAX_SECONDS,
				Math.max(MIN_SECONDS, Number.isFinite(seconds) ? seconds : 120)
			),
			droppedDistractors: dropped
		}
	};
}
