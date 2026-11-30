import { parseAnswer, type Primitive } from './answers';
import type { VerifierClient } from './client';
import { failedCodeResult, runHiddenTests } from './runner/code-check';
import type { Runner } from './runner/client';
import type { CheckResult } from './result';
import { answerPrimitive, checkerSpecSchema } from './specs';

/** What the check needs of an item. A `ServerItem` of core has all of it. */
export interface CheckableItem {
	answerType: string;
	key: { checkerSpec: unknown };
	tests: { entry_points?: unknown; hidden?: unknown } | null;
}

export interface CheckDeps {
	verifier: VerifierClient;
	/** Only items with code need it. */
	runner?: Runner;
}

export interface CheckBudget {
	/** For the verifier. */
	timeoutMs: number;
	/** Wall clock of the learner's code, in seconds. */
	wallSeconds: number;
}

/** The inline check of a request: two seconds in all, the code gets what is left after the verifier's share. */
export const inlineBudget: CheckBudget = { timeoutMs: 1500, wallSeconds: 2 };
/** The check in the worker has room for slower things. */
export const queuedBudget: CheckBudget = { timeoutMs: 10_000, wallSeconds: 10 };

/** The answer is not of the shape the item's checker reads. A refusal of the request, not a verdict. */
export class AnswerShapeError extends Error {
	override readonly name = 'AnswerShapeError';
}

/** A stored specification carries the version of its own format; the checker's schema does not know it. */
function withoutVersion(spec: unknown): unknown {
	if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) return spec;
	const rest: Record<string, unknown> = { ...spec };
	delete rest.schema_version;
	return rest;
}

/** The primitive whose answer schema reads the answer of an item. */
export function primitiveOf(spec: unknown): Primitive {
	const parsed = checkerSpecSchema.safeParse(withoutVersion(spec));
	if (!parsed.success)
		throw new AnswerShapeError('the checker specification of the item is invalid');
	return answerPrimitive(parsed.data);
}

/** Validates the learner's answer against what the item's checker reads. */
export function validateAnswer(item: Pick<CheckableItem, 'key'>, answer: unknown): void {
	const primitive = primitiveOf(item.key.checkerSpec);
	// A code answer is the source text; the check turns it into outputs.
	if (primitive === 'code_io') {
		if (typeof answer !== 'string' || answer.length === 0 || answer.length > 20_000) {
			throw new AnswerShapeError('the code is empty or too long');
		}
		return;
	}
	const parsed = parseAnswer(primitive, answer);
	if (!parsed.success)
		throw new AnswerShapeError(
			`the answer does not fit the task: ${parsed.error.issues[0]?.message ?? ''}`
		);
}

const inconclusive = (
	reason: string,
	message: string,
	source: CheckResult['source'],
	primitive: string
): CheckResult => ({
	verdict: 'inconclusive',
	score: 0,
	reason,
	message,
	details: {},
	primitive,
	source,
	engine: 'runner',
	elapsed_ms: 0
});

/**
 * Judges an answer, whatever its type: the verifier for everything, and for code first the
 * runner, whose outputs then go to the verifier's `code_io` comparison (verdict source `tests`).
 * Rejects with `VerifierUnavailableError` when the verifier cannot be reached, so that the
 * caller keeps the attempt pending and queues the check; the learner is never judged for that.
 */
export async function checkAnswer(
	deps: CheckDeps,
	item: CheckableItem,
	answer: unknown,
	budget: CheckBudget = inlineBudget
): Promise<CheckResult> {
	validateAnswer(item, answer);
	const spec = checkerSpecSchema.parse(withoutVersion(item.key.checkerSpec));
	if (spec.primitive !== 'code_io') {
		return deps.verifier.check(spec, answer, { timeoutMs: budget.timeoutMs });
	}

	if (!deps.runner)
		return inconclusive('internal_error', 'No runner is configured', 'tests', 'code_io');
	const entryPoints = Array.isArray(item.tests?.entry_points)
		? item.tests.entry_points.filter((e): e is string => typeof e === 'string')
		: [];
	const hidden = Array.isArray(item.tests?.hidden) ? item.tests.hidden : [];
	if (hidden.length === 0)
		return inconclusive('internal_error', 'The item has no hidden tests', 'tests', 'code_io');
	const run = await runHiddenTests(
		deps.runner,
		answer as string,
		{ entryPoints, hidden },
		{
			wallSeconds: budget.wallSeconds
		}
	);
	if (run.kind === 'inconclusive') return inconclusive(run.reason, run.message, 'tests', 'code_io');
	if (run.kind === 'failed') return failedCodeResult(run, 'runner');
	return deps.verifier.check(spec, run.outputs, { timeoutMs: budget.timeoutMs });
}

/** What the database stores of a check result, without the database's types. */
export interface VerdictFields {
	source: CheckResult['source'];
	outcome: 'correct' | 'incorrect' | 'partial' | 'inconclusive';
	score: number;
	firstErrorStep?: number;
	detail: {
		schema_version: 1;
		reason: string | null;
		message: string | null;
		primitive: string;
		details: Record<string, unknown>;
	};
	engineVersion: string;
}

export function verdictFromCheck(result: CheckResult): VerdictFields {
	const outcome =
		result.verdict === 'inconclusive'
			? 'inconclusive'
			: result.verdict === 'correct'
				? 'correct'
				: result.score > 0 && result.score < 1
					? 'partial'
					: 'incorrect';
	const wrong = result.details.first_wrong_step;
	const fields: VerdictFields = {
		source: result.source,
		outcome,
		score: outcome === 'inconclusive' ? 0 : result.score,
		detail: {
			schema_version: 1,
			reason: result.reason,
			message: result.message,
			primitive: result.primitive,
			details: result.details
		},
		engineVersion: result.engine
	};
	// The verifier counts lines from 0, the verdict from 1.
	if (typeof wrong === 'number' && Number.isInteger(wrong) && wrong >= 0)
		fields.firstErrorStep = wrong + 1;
	return fields;
}
