import { authorStatement, type AuthoringResult } from './authoring';
import type { LeanClient } from './client';
import type { AuthoringModels } from './models';

/**
 * The harness that compares candidate formaliser models on the course's own statements
 * (including Mistral's Leanstral, once a slot for it is configured). It measures what the
 * authoring protocol asks of a formaliser: does the statement elaborate, is it proved within
 * the round limit, how many rounds does that take, how often is the result flagged. Whether
 * the statement says what the lecturer meant is the review screen's question, and a person's.
 * Running it needs the real service and real model slots: it is not run in this repository's tests.
 */
export interface Candidate {
	name: string;
	models: AuthoringModels;
	/** Spending of the candidate so far, in micro-dollars, read before and after the run. */
	spentMicroUsd?: () => Promise<number>;
}

export interface CompareStatement {
	id: string;
	statementMd: string;
	referenceProofMd: string | null;
}

export interface CandidateReport {
	name: string;
	statements: number;
	elaborated: number;
	proved: number;
	verified: number;
	flagged: number;
	unavailableReasons: Record<string, number>;
	meanStatementRounds: number;
	meanProofRounds: number;
	costMicroUsd: number | null;
	perStatement: { id: string; status: AuthoringResult['status']; reason: string }[];
}

export async function compareFormalisers(
	lean: LeanClient,
	candidates: Candidate[],
	statements: CompareStatement[]
): Promise<CandidateReport[]> {
	const reports: CandidateReport[] = [];
	for (const candidate of candidates) {
		const before = candidate.spentMicroUsd ? await candidate.spentMicroUsd() : null;
		const results: AuthoringResult[] = [];
		const perStatement: CandidateReport['perStatement'] = [];
		for (const statement of statements) {
			const result = await authorStatement(
				{ lean, models: candidate.models },
				{ statementMd: statement.statementMd, referenceProofMd: statement.referenceProofMd }
			);
			results.push(result);
			perStatement.push({ id: statement.id, status: result.status, reason: result.reason });
		}
		const after = candidate.spentMicroUsd ? await candidate.spentMicroUsd() : null;
		const unavailableReasons: Record<string, number> = {};
		for (const result of results) {
			if (result.status === 'unavailable')
				unavailableReasons[result.reason] = (unavailableReasons[result.reason] ?? 0) + 1;
		}
		const mean = (values: number[]) =>
			values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
		reports.push({
			name: candidate.name,
			statements: results.length,
			elaborated: results.filter((r) => r.checks.elaborates).length,
			proved: results.filter((r) => r.checks.proved).length,
			verified: results.filter((r) => r.status === 'verified').length,
			flagged: results.filter((r) => r.status === 'verified' && r.checks.flags.length > 0).length,
			unavailableReasons,
			meanStatementRounds: mean(results.map((r) => r.checks.statementRounds)),
			meanProofRounds: mean(
				results.filter((r) => r.checks.elaborates).map((r) => r.checks.proofRounds)
			),
			costMicroUsd: before !== null && after !== null ? after - before : null,
			perStatement
		});
	}
	return reports;
}
