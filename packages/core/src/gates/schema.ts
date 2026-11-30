import type { AnswerType, CheckerSpec, Json } from '../index';
import { referenceStandIns, withStandIns } from './resolve';
import type { Distractor, GateFailure, GateSchemas, GateTemplate } from './types';

/** The checker primitives that fit each kind of answer input. */
export const primitivesByAnswerType: Record<AnswerType, readonly string[]> = {
	math: ['number', 'probability', 'expression', 'function', 'gradient'],
	matrix: ['matrix', 'span', 'basis', 'eigenpairs', 'factorisation', 'property'],
	set: ['number_set', 'expression_set', 'set_equal', 'interval'],
	steps: ['steps'],
	choice: ['choice'],
	ordering: ['ordering'],
	gaps: ['gaps'],
	code: ['code_io'],
	// Judged by a rubric and by the learner's own assessment, not by a checker library.
	proof: ['rubric']
};

/** The types a parameter can have in a parameter schema. */
export const paramTypes = [
	'integer',
	'number',
	'string',
	'boolean',
	'list',
	'matrix',
	'vector',
	'set',
	'expression'
] as const;
export type ParamType = (typeof paramTypes)[number];

export const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

export function placeholders(prompt: string): string[] {
	return [...new Set([...prompt.matchAll(PLACEHOLDER)].map((match) => match[1]!))];
}

/** The declared parameters, or null when the schema is not of the form `{ params: { name: { type } } }`. */
export function declaredParams(schema: unknown): Record<string, ParamType> | null {
	if (typeof schema !== 'object' || schema === null) return null;
	const params = (schema as { params?: unknown }).params;
	if (typeof params !== 'object' || params === null || Array.isArray(params)) return null;
	const out: Record<string, ParamType> = {};
	for (const [name, definition] of Object.entries(params)) {
		const type = (definition as { type?: unknown } | null)?.type;
		if (typeof type !== 'string' || !(paramTypes as readonly string[]).includes(type)) return null;
		out[name] = type as ParamType;
	}
	return out;
}

/** The distractors as stored: `{ items: [{ misconception, solver }] }`. Null when they are malformed. */
export function readDistractors(stored: unknown): Distractor[] | null {
	if (stored === null || stored === undefined) return [];
	const items = (stored as { items?: unknown }).items;
	if (items === undefined) return [];
	if (!Array.isArray(items)) return null;
	const out: Distractor[] = [];
	for (const item of items) {
		const { misconception, solver } = (item ?? {}) as Record<string, unknown>;
		if (typeof misconception !== 'string' || typeof solver !== 'string') return null;
		out.push({ misconception, solver });
	}
	return out;
}

const definesSolve = /^\s*def\s+solve\s*\(/m;
const definesGenerate = /^\s*def\s+generate\s*\(/m;

const failure = (code: string, message: string, evidence?: Json): GateFailure =>
	evidence === undefined ? { code, message } : { code, message, evidence };

/** G1: all parts are present and well typed. Nothing is run. */
export function checkSchema(template: GateTemplate, schemas: GateSchemas): GateFailure[] {
	const failures: GateFailure[] = [];
	if (template.promptTemplateMd.trim() === '')
		failures.push(failure('prompt_empty', 'The prompt template is empty.'));

	const declared = template.paramSchema === null ? null : declaredParams(template.paramSchema);
	if (template.paramSchema === null) {
		failures.push(failure('param_schema_missing', 'The parameter schema is missing.'));
	} else if (declared === null) {
		failures.push(
			failure(
				'param_schema_invalid',
				'The parameter schema must list each parameter with a known type.',
				{ types: [...paramTypes] }
			)
		);
	} else {
		const unknown = placeholders(template.promptTemplateMd).filter((name) => !(name in declared));
		if (unknown.length > 0)
			failures.push(
				failure(
					'placeholder_unknown',
					'The prompt uses parameters that the schema does not declare.',
					{
						names: unknown
					}
				)
			);
	}

	if (!template.generatorCode?.trim()) {
		failures.push(failure('generator_missing', 'The generator is missing.'));
	} else if (!definesGenerate.test(template.generatorCode)) {
		failures.push(failure('generator_entry', 'The generator must define generate(rng).'));
	}
	if (!template.solverCode?.trim()) {
		failures.push(failure('solver_missing', 'The solver is missing.'));
	} else if (!definesSolve.test(template.solverCode)) {
		failures.push(failure('solver_entry', 'The solver must define solve(p).'));
	}

	if (template.checkerSpec === null) {
		failures.push(failure('checker_missing', 'The checker specification is missing.'));
	} else {
		let parsed = schemas.parseChecker(withStandIns(template.checkerSpec, referenceStandIns[0]!));
		for (const standIn of referenceStandIns.slice(1)) {
			if (parsed.ok) break;
			const attempt = schemas.parseChecker(withStandIns(template.checkerSpec, standIn));
			if (attempt.ok) parsed = attempt;
		}
		if (!parsed.ok) {
			failures.push(
				failure('checker_invalid', 'The checker specification is not valid.', {
					issues: parsed.issues
				})
			);
		} else if (
			!primitivesByAnswerType[template.answerType].includes(template.checkerSpec.primitive ?? '')
		) {
			failures.push(
				failure('checker_answer_type', 'The checker does not fit the answer type.', {
					answer_type: template.answerType,
					primitive: template.checkerSpec.primitive ?? null,
					fitting: [...primitivesByAnswerType[template.answerType]]
				})
			);
		}
	}

	const distractors = readDistractors(template.distractors);
	if (distractors === null) {
		failures.push(
			failure(
				'distractors_invalid',
				'Each wrong-answer example needs a misconception and a solver.'
			)
		);
	} else {
		distractors.forEach((distractor, index) => {
			if (distractor.misconception.trim() === '' || !definesSolve.test(distractor.solver))
				failures.push(
					failure(
						'distractor_invalid',
						'A wrong-answer example needs a misconception and a solver that defines solve(p).',
						{ index }
					)
				);
		});
	}

	if (!Number.isInteger(template.expectedSeconds) || template.expectedSeconds <= 0)
		failures.push(
			failure('expected_seconds', 'The expected time must be a positive number of seconds.')
		);
	return failures;
}

export type { CheckerSpec };
