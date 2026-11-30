export { equivalentForms, mapEntries, perturbations } from './forms';
export type { Variant } from './forms';
export { formatMath, renderPrompt } from './render';
export { ResolveError, resolveChecker, withStandIns } from './resolve';
export { buildProgram, CASE_ENTRY } from './prelude';
export {
	checkSchema,
	declaredParams,
	paramTypes,
	placeholders,
	primitivesByAnswerType,
	readDistractors
} from './schema';
export type { ParamType } from './schema';
export {
	DEGENERATE_SHARE,
	G2_SEEDS,
	G4_SAMPLES,
	G5_SAMPLES,
	runGates,
	stableJson,
	statusAfterRun
} from './run';
export type { RunGatesOptions } from './run';
export { gateIds, GateInfrastructureError } from './types';
export type {
	CaseBatch,
	CaseCall,
	CaseLimits,
	CaseOutput,
	CheckOutcome,
	Counterexample,
	Distractor,
	GateFailure,
	GateId,
	GatePorts,
	GateResult,
	GateRunner,
	GateSchemas,
	GateStatus,
	GateTemplate,
	GateVerifier,
	ReportSample,
	ReportOutcome,
	Sample,
	SchemaIssues,
	ValidationReport
} from './types';
