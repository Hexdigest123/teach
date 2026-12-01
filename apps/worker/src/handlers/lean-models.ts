import type { Db } from '@teach/db';
import {
	ModelFailure,
	type AuditLabel,
	type AuthoringModels,
	type LeanModels,
	type LeanStatement
} from '@teach/lean';
import type { CallContext, Gateway } from '@teach/llm';
import {
	leanBackTranslateClaims,
	leanBackTranslateStatement,
	leanCompareSteps,
	leanFormaliseStatement,
	leanListDifferences,
	leanMessages,
	leanProveStatement,
	leanProveStep,
	leanRepairClaim,
	leanSplitProof,
	leanTranslateSteps
} from '@teach/prompts';
import type { z } from 'zod';
import { backgroundGateway, workerGateway } from './gateway';

/** The statement as the models see it: opens and the declaration, without imports. */
export function statementText(statement: LeanStatement): string {
	return [...statement.opens, statement.source].join('\n');
}

/**
 * The models of the Lean protocol, made of the gateway and the prompts. A model that cannot
 * answer in the shape asked for, or that the budget blocks, is a `ModelFailure`, which the
 * protocol turns into `inconclusive` or `unavailable`. A provider that fails is an error of
 * the job, which runs again.
 */
export function createLeanModels(
	gateway: Gateway,
	context: CallContext
): LeanModels & AuthoringModels {
	async function ask<Schema extends z.ZodType>(
		prompt: { id: string; version: number; system: string; output: Schema; role?: string },
		role: 'formaliser' | 'validator',
		content: string
	): Promise<z.output<Schema>> {
		const result = await gateway.generateObject({
			role,
			prompt,
			schema: prompt.output as z.ZodType<z.output<Schema>>,
			messages: [{ role: 'user', content }],
			context
		});
		if (result.ok) return result.value;
		if (result.reason === 'invalid_output') throw new ModelFailure('invalid_output');
		if (result.reason === 'budget_reached') throw new ModelFailure('budget_reached');
		throw new Error(`The ${role} model could not be called: ${result.reason}`);
	}

	return {
		async split({ answer, locale }) {
			const out = await ask(leanSplitProof, 'validator', leanMessages.split({ answer, locale }));
			return out.steps;
		},
		async translate({ statement, steps }) {
			const out = await ask(
				leanTranslateSteps,
				'formaliser',
				leanMessages.translate({ statement: statementText(statement), steps })
			);
			return out.steps;
		},
		async repairClaim({ statement, step, claim, errors }) {
			const out = await ask(
				leanRepairClaim,
				'formaliser',
				leanMessages.repair({
					statement: statementText(statement),
					quote: step.quote,
					claim,
					errors
				})
			);
			return out.claim;
		},
		async backTranslate({ claims, locale }) {
			const out = await ask(
				leanBackTranslateClaims,
				'validator',
				leanMessages.backTranslate({ claims, locale })
			);
			return out.claims;
		},
		async backTranslateStatement({ statement, locale }) {
			const out = await ask(
				leanBackTranslateStatement,
				'validator',
				leanMessages.backTranslateStatement({ statement: statementText(statement), locale })
			);
			return out.text;
		},
		async compare({ pairs }) {
			const out = await ask(leanCompareSteps, 'validator', leanMessages.compare({ pairs }));
			return out.pairs.map((p) => ({ index: p.index, label: p.label satisfies AuditLabel }));
		},
		async proveStep({ statement, steps, index }) {
			const target = steps[index - 1];
			if (!target) return null;
			const out = await ask(
				leanProveStep,
				'formaliser',
				leanMessages.proveStep({
					statement: statementText(statement),
					hypotheses: steps.slice(0, index - 1).map((s, i) => `step_${i + 1} : ${s.claim}`),
					claim: target.claim
				})
			);
			return out.proof;
		},
		async formaliseStatement({ statementMd, locale, errors }) {
			const out = await ask(
				leanFormaliseStatement,
				'formaliser',
				leanMessages.formaliseStatement({ statementMd, locale, errors: errors ?? [] })
			);
			return { imports: out.imports, opens: out.opens, source: out.source };
		},
		async proveStatement({ statement, referenceProofMd, previousProof, errors }) {
			const out = await ask(
				leanProveStatement,
				'formaliser',
				leanMessages.proveStatement({
					statement: statementText(statement),
					referenceProofMd,
					previousProof,
					errors: errors ?? []
				})
			);
			return out.proof;
		},
		async listDifferences({ statementMd, backTranslationMd, locale }) {
			const out = await ask(
				leanListDifferences,
				'validator',
				leanMessages.listDifferences({ statementMd, backTranslationMd, locale })
			);
			return out.differences;
		}
	};
}

/** For the Lean check of a learner's attempt, who waits for it: live. */
export const modelsFromEnvironment = (db: Db, context: CallContext) =>
	createLeanModels(workerGateway(db), context);

/** For the Lean statement of a template, which nobody waits on: background, batched in production. */
export const backgroundModelsFromEnvironment = (db: Db, context: CallContext) =>
	createLeanModels(backgroundGateway(db), context);
