import { claimTactics } from '@teach/lean';
import { z } from 'zod';
import { definePrompt, untrusted, untrustedDataRule } from '../../define';
import protocol from './01-protocol';
import tasks from './02-tasks';

/**
 * The prompts of the Lean protocol (docs/07, A1 to A5 and T1 to T6). The roles: the
 * `formaliser` translates and proves, the `validator` splits, describes and compares. Every
 * answer is checked again by code in `@teach/lean`; none of them decides anything alone.
 */
const step = z.object({
	index: z.number().int(),
	claim: z.string().nullable(),
	tactic: z.enum(claimTactics).nullable(),
	facts: z.array(z.string()),
	gapReason: z.string().nullable()
});

export const leanSplitProof = definePrompt({
	id: 'lean.split-proof',
	version: 1,
	role: 'validator',
	fragments: [protocol, tasks.split, untrustedDataRule],
	output: z.object({ steps: z.array(z.object({ quote: z.string() })) })
});

export const leanTranslateSteps = definePrompt({
	id: 'lean.translate-steps',
	version: 1,
	role: 'formaliser',
	fragments: [
		protocol,
		tasks.translate,
		`Allowed justifications: ${claimTactics.join(', ')}.`,
		untrustedDataRule
	],
	output: z.object({ steps: z.array(step) })
});

export const leanRepairClaim = definePrompt({
	id: 'lean.repair-claim',
	version: 1,
	role: 'formaliser',
	fragments: [protocol, tasks.repair, untrustedDataRule],
	output: z.object({ claim: z.string().nullable() })
});

export const leanBackTranslateClaims = definePrompt({
	id: 'lean.back-translate-claims',
	version: 1,
	role: 'validator',
	fragments: [protocol, tasks.backTranslate, untrustedDataRule],
	output: z.object({ claims: z.array(z.object({ index: z.number().int(), text: z.string() })) })
});

export const leanCompareSteps = definePrompt({
	id: 'lean.compare-steps',
	version: 1,
	role: 'validator',
	fragments: [protocol, tasks.compare, untrustedDataRule],
	output: z.object({
		pairs: z.array(
			z.object({
				index: z.number().int(),
				label: z.enum(['same', 'weaker', 'stronger', 'different'])
			})
		)
	})
});

export const leanProveStep = definePrompt({
	id: 'lean.prove-step',
	version: 1,
	role: 'formaliser',
	fragments: [protocol, tasks.proveStep, untrustedDataRule],
	output: z.object({ proof: z.string().nullable() })
});

export const leanFormaliseStatement = definePrompt({
	id: 'lean.formalise-statement',
	version: 1,
	role: 'formaliser',
	fragments: [protocol, tasks.formaliseStatement, untrustedDataRule],
	output: z.object({
		imports: z.array(z.string()),
		opens: z.array(z.string()),
		source: z.string()
	})
});

export const leanProveStatement = definePrompt({
	id: 'lean.prove-statement',
	version: 1,
	role: 'formaliser',
	fragments: [protocol, tasks.proveStatement, untrustedDataRule],
	output: z.object({ proof: z.string() })
});

export const leanBackTranslateStatement = definePrompt({
	id: 'lean.back-translate-statement',
	version: 1,
	role: 'validator',
	fragments: [protocol, tasks.backTranslateStatement, untrustedDataRule],
	output: z.object({ text: z.string() })
});

export const leanListDifferences = definePrompt({
	id: 'lean.list-differences',
	version: 1,
	role: 'validator',
	fragments: [protocol, tasks.listDifferences, untrustedDataRule],
	output: z.object({ differences: z.array(z.string()) })
});

type Locale = 'de' | 'en';
const language = (locale: Locale) => `Language: ${locale === 'de' ? 'German' : 'English'}`;
const lines = (...parts: (string | false)[]) => parts.filter((part) => part !== false).join('\n\n');

export const leanMessages = {
	split: (input: { answer: string; locale: Locale }) =>
		lines(language(input.locale), untrusted('learner proof', input.answer)),
	translate: (input: { statement: string; steps: { index: number; quote: string }[] }) =>
		lines(
			untrusted('approved statement', input.statement),
			untrusted('steps', input.steps.map((s) => `${s.index}. ${s.quote}`).join('\n---\n'))
		),
	repair: (input: { statement: string; quote: string; claim: string; errors: string[] }) =>
		lines(
			untrusted('approved statement', input.statement),
			untrusted('learner step', input.quote),
			untrusted('claim', input.claim),
			untrusted('lean errors', input.errors.join('\n') || 'none')
		),
	backTranslate: (input: { claims: { index: number; claim: string }[]; locale: Locale }) =>
		lines(
			language(input.locale),
			untrusted('claims', input.claims.map((c) => `${c.index}. ${c.claim}`).join('\n'))
		),
	compare: (input: { pairs: { index: number; learner: string; backTranslation: string }[] }) =>
		lines(
			untrusted(
				'pairs',
				input.pairs
					.map((p) => `${p.index}.\nlearner: ${p.learner}\nclaim says: ${p.backTranslation}`)
					.join('\n---\n')
			)
		),
	proveStep: (input: { statement: string; hypotheses: string[]; claim: string }) =>
		lines(
			untrusted('approved statement', input.statement),
			untrusted('earlier claims', input.hypotheses.join('\n') || 'none'),
			untrusted('claim', input.claim)
		),
	formaliseStatement: (input: { statementMd: string; locale: Locale; errors: string[] }) =>
		lines(
			language(input.locale),
			untrusted('lecturer statement', input.statementMd),
			input.errors.length > 0 && untrusted('lean errors of the last try', input.errors.join('\n'))
		),
	proveStatement: (input: {
		statement: string;
		referenceProofMd: string | null;
		previousProof?: string;
		errors: string[];
	}) =>
		lines(
			untrusted('statement', input.statement),
			untrusted('lecturer proof', input.referenceProofMd ?? 'none'),
			input.previousProof !== undefined && untrusted('previous proof', input.previousProof),
			input.errors.length > 0 && untrusted('lean errors', input.errors.join('\n'))
		),
	backTranslateStatement: (input: { statement: string; locale: Locale }) =>
		lines(language(input.locale), untrusted('lean statement', input.statement)),
	listDifferences: (input: { statementMd: string; backTranslationMd: string; locale: Locale }) =>
		lines(
			language(input.locale),
			untrusted('original', input.statementMd),
			untrusted('derived text', input.backTranslationMd)
		)
};
