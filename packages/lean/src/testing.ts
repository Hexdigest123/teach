/* eslint-disable @typescript-eslint/require-await -- stand-ins for async ports answer at once */
import type { LeanClient } from './client';
import type { AuditLabel, AuthoringModels, LeanModels, TranslatedStep } from './models';
import type { ClaimsResult, LeanEngine, LeanStatement, ProveResult } from './protocol';

export const engine: LeanEngine = {
	lean: '4.36.0',
	mathlib: 'abcdef0123456789',
	kernel: 'lean',
	isolation: 'test'
};
export const statement: LeanStatement = {
	imports: ['Mathlib.Tactic.Linarith'],
	opens: [],
	source: 'theorem t2 (x : ℤ) (h : 2 * x + 1 = 7) : x = 3'
};

const envelope = { status: 'done' as const, finished: true, elapsed_ms: 1, engine, global: [] };

export const proveResult = (
	accepted: boolean,
	reason = accepted ? 'ok' : 'error'
): ProveResult => ({
	...envelope,
	accepted,
	reason,
	axioms: []
});

/** A Lean stand-in for the tests of the protocol: it answers by a table, not by mathematics. */
export interface FakeLeanScript {
	/** Service status of each claim by its text. Default: closed. */
	claim?: (claim: string) => 'closed' | 'failed' | 'elab_error';
	/** Claims that are refuted by the tactic. */
	refuted?: (claim: string, tactic: string) => boolean;
	stepProof?: (index: number) => boolean;
	assemble?: ProveResult;
}

export function fakeLean(script: FakeLeanScript = {}): LeanClient & { calls: string[] } {
	const calls: string[] = [];
	return {
		calls,
		async claims(_s, steps, options) {
			calls.push(options?.refute ? `refute:${options.refute}` : 'claims');
			const result: ClaimsResult = {
				...envelope,
				steps: steps.map((step, position) => {
					const index = position + 1;
					let status: ClaimsResult['steps'][number]['status'];
					if (options?.refute) {
						status = script.refuted?.(step.claim, options.refute) ? 'refuted' : 'not_refuted';
					} else if (step.tactic === null) status = 'gap';
					else status = script.claim?.(step.claim) ?? 'closed';
					return {
						index,
						status,
						messages:
							status === 'elab_error'
								? [
										{
											severity: 'error',
											line: 1,
											column: 0,
											end_line: 1,
											text: 'unknown identifier'
										}
									]
								: []
					};
				})
			};
			return result;
		},
		async assemble() {
			calls.push('assemble');
			return script.assemble ?? proveResult(true);
		},
		async proveStep(_s, _steps, index) {
			calls.push(`proveStep:${index}`);
			return proveResult(script.stepProof?.(index) ?? false);
		},
		async prove() {
			calls.push('prove');
			return proveResult(true);
		},
		async elaborate() {
			calls.push('elaborate');
			return { ...envelope, ok: true, messages: [], name: 't2' };
		},
		async probe() {
			calls.push('probe');
			return { ...envelope, probes: [] };
		},
		async health() {
			return { status: 'ok', isolation: 'test', kernel: 'lean' };
		},
		async version() {
			return engine;
		}
	};
}

export interface ScriptedModels extends LeanModels {
	log: string[];
}

export function scriptedModels(options: {
	quotes: string[];
	translate: (index: number, quote: string) => Partial<TranslatedStep>;
	label?: (index: number) => AuditLabel;
	proveStep?: () => string | null;
	repair?: () => string | null;
}): ScriptedModels {
	const log: string[] = [];
	return {
		log,
		async split() {
			log.push('split');
			return options.quotes.map((quote) => ({ quote }));
		},
		async translate({ steps }) {
			log.push('translate');
			return steps.map((step) => ({
				index: step.index,
				claim: `claim ${step.index}`,
				tactic: 'omega',
				facts: [],
				gapReason: null,
				...options.translate(step.index, step.quote)
			}));
		},
		async repairClaim() {
			log.push('repair');
			return options.repair?.() ?? null;
		},
		async backTranslate({ claims }) {
			log.push('back');
			return claims.map((c) => ({ index: c.index, text: `says ${c.claim}` }));
		},
		async compare({ pairs }) {
			log.push('compare');
			return pairs.map((p) => ({ index: p.index, label: options.label?.(p.index) ?? 'same' }));
		},
		async proveStep() {
			log.push('proveStep');
			return options.proveStep?.() ?? null;
		}
	};
}

export function scriptedAuthoring(overrides: Partial<AuthoringModels> = {}): AuthoringModels {
	return {
		async formaliseStatement() {
			return statement;
		},
		async proveStatement() {
			return 'omega';
		},
		async backTranslateStatement() {
			return 'Wenn 2x+1=7, dann x=3.';
		},
		async listDifferences() {
			return [];
		},
		...overrides
	};
}
