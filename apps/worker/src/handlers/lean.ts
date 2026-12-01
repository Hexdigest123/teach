import {
	addVerdict,
	findFormalStatement,
	findLeanCheckInput,
	findTemplateForStatement,
	saveAuthoredStatement,
	type Db
} from '@teach/db';
import type { InputOf, leanAttemptCheck, leanStatementAuthor } from '@teach/jobs';
import {
	authorStatement,
	checkProof,
	createLeanClient,
	defaultLeanUrl,
	engineVersion,
	type AuthoringModels,
	type LeanClient,
	type LeanModels,
	type LeanStatement
} from '@teach/lean';
import type { CallContext } from '@teach/llm';
import type { JobHandler } from '../handler';
import { backgroundModelsFromEnvironment, modelsFromEnvironment } from './lean-models';

export interface LeanDeps {
	lean: () => LeanClient;
	models: (db: Db, context: CallContext) => LeanModels & AuthoringModels;
}

let shared: LeanClient | undefined;
/** The Lean service at the address of the environment, made when first needed. */
export function leanFromEnvironment(env: NodeJS.ProcessEnv = process.env): LeanClient {
	shared ??= createLeanClient({ baseUrl: env.LEAN_URL ?? defaultLeanUrl });
	return shared;
}

const defaultDeps: LeanDeps = { lean: leanFromEnvironment, models: modelsFromEnvironment };

class LeanJobError extends Error {
	constructor(reason: string) {
		super(reason);
		this.name = 'LeanJobError';
	}
}

/** The text of a free-text proof answer. The shape is the one of the proof input of M8 part A. */
export function proofTextOf(answer: unknown): string | null {
	if (typeof answer !== 'object' || answer === null) return null;
	const text = (answer as Record<string, unknown>).text;
	return typeof text === 'string' && text.trim() !== '' ? text : null;
}

/** The reference proof the lecturer gave, kept in the rubric of the template. */
export function referenceProofOf(rubric: unknown): string | null {
	if (typeof rubric !== 'object' || rubric === null) return null;
	const value = (rubric as Record<string, unknown>).reference_proof_md;
	return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * Authoring steps A1 to A5 for one template. Everything before the commit only reads and
 * calls the service and the models, so a crash makes it run again; the row is written by the
 * effect of the commit. A statement that a person approved is left alone.
 */
export function createLeanStatementHandler(
	deps: LeanDeps = defaultDeps
): JobHandler<InputOf<typeof leanStatementAuthor>> {
	return async (context) => {
		const { templateId, locale, meantTrivial } = context.input;
		const template = await findTemplateForStatement(context.db, templateId);
		if (!template) throw new LeanJobError('template_not_found');
		if ((await findFormalStatement(context.db, templateId))?.status === 'approved') {
			await context.commit();
			return;
		}
		const models = deps.models(context.db, {
			userId: null,
			courseId: template.courseId,
			jobRunId: context.run.id,
			entityKind: 'template',
			entityId: templateId
		});
		const result = await authorStatement(
			{ lean: deps.lean(), models },
			{
				statementMd: template.promptTemplateMd,
				referenceProofMd: referenceProofOf(template.rubric),
				locale,
				meantTrivial
			}
		);
		await context.commit(async (tx) => {
			await saveAuthoredStatement(tx, {
				templateId,
				statementMd: template.promptTemplateMd,
				meantTrivial,
				status: result.status,
				reason: result.reason,
				leanSource: result.statement?.source ?? null,
				imports: result.statement?.imports ?? [],
				opens: result.statement?.opens ?? [],
				toolchain: result.engine?.lean ?? null,
				mathlibRev: result.engine?.mathlib ?? null,
				referenceProof: result.referenceProof,
				backTranslationMd: result.backTranslationMd,
				checks: { ...result.checks, kernel: result.engine?.kernel ?? 'unknown' }
			});
		});
	};
}

/**
 * Attempt steps T1 to T7. The verdict is written by the effect of the commit; a crash before
 * it runs the whole check again, which costs model calls and nothing else. An attempt on a
 * template without an approved statement gets no `lean` verdict: the other tiers decide.
 */
export function createLeanAttemptHandler(
	deps: LeanDeps = defaultDeps
): JobHandler<InputOf<typeof leanAttemptCheck>> {
	return async (context) => {
		const { attemptId, locale } = context.input;
		const found = await findLeanCheckInput(context.db, attemptId);
		if (!found) throw new LeanJobError('attempt_not_found');
		if (!found.statement?.leanSource) {
			await context.commit();
			return;
		}
		const statement: LeanStatement = {
			imports: found.statement.imports,
			opens: found.statement.opens,
			source: found.statement.leanSource
		};
		const answer = proofTextOf(found.attempt.answer);
		const models = deps.models(context.db, {
			userId: found.attempt.userId,
			courseId: found.attempt.courseId,
			jobRunId: context.run.id,
			entityKind: 'attempt',
			entityId: attemptId
		});
		const result =
			answer === null
				? ({
						outcome: 'inconclusive',
						firstErrorStep: null,
						reason: 'no_text',
						steps: [],
						engine: null,
						leanCalls: 0
					} as const)
				: await checkProof({ lean: deps.lean(), models }, { statement, answer, locale });
		await context.commit(async (tx) => {
			await addVerdict(tx, {
				attemptId,
				source: 'lean',
				outcome: result.outcome,
				firstErrorStep: result.firstErrorStep ?? undefined,
				detail: {
					schema_version: 1,
					reason: result.reason,
					steps: result.steps,
					lean_calls: result.leanCalls,
					kernel: result.engine?.kernel ?? null
				},
				engineVersion: engineVersion(result.engine)
			});
		});
	};
}

export const leanStatementHandler = createLeanStatementHandler({
	...defaultDeps,
	models: backgroundModelsFromEnvironment
});
export const leanAttemptHandler = createLeanAttemptHandler();
