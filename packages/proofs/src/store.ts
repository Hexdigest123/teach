import {
	addVerdict,
	createAttempt,
	findServerItem,
	insertProofAssessment,
	listProofAssessments,
	listVerdicts,
	lockAttempt,
	resolveAttemptAndUpdateState,
	servesAsCheck,
	type Executor,
	type Versioned,
	type Tx
} from '@teach/db';
import type { Assessment } from './assess';
import { scoreAssessment, zeroAssessment } from './assess';
import { combineAssessments, selfVerdict } from './combine';
import { belowMinimum, parseRubric, type Rubric } from './rubric';

/** The version written on the verdicts of this package. */
export const PROOFS_ENGINE = 'proofs-1';

export type { ProofAssessor } from '@teach/db';
import type { ProofAssessor } from '@teach/db';

/** What is stored of one assessment: the scored criteria, or the fact that the assessor failed. */
export type StoredAssessment =
	| ({ schema_version: 1; status: 'ok' } & Assessment)
	| { schema_version: 1; status: 'failed'; reason: string };

/** The text a learner wrote, from the stored answer of an attempt. */
export function proofText(answer: unknown): string {
	const value = (answer as { value?: unknown } | null)?.value;
	return typeof value === 'string' ? value : '';
}

/** The rubric of an item, or null when the item holds no valid one. */
export const rubricOfItem = (checkerSpec: unknown): Rubric | null => parseRubric(checkerSpec);

/**
 * Writes the `ai` verdict of an answer that is below the minimum length: zero by rule, and no
 * model is asked. Like every `ai` verdict it decides nothing until the learner's own agrees.
 */
export async function recordZeroByRule(tx: Tx, attemptId: string, rubric: Rubric): Promise<void> {
	const zero = zeroAssessment(rubric);
	await addVerdict(tx, {
		attemptId,
		source: 'ai',
		outcome: 'incorrect',
		score: 0,
		detail: {
			schema_version: 1,
			reason: 'too_short',
			agreed: true,
			points: 0,
			total_points: rubric.totalPoints,
			assessments: [zero]
		},
		engineVersion: PROOFS_ENGINE
	});
}

/**
 * Stores one assessment and, when both have arrived, the `ai` verdict made from them. Whichever
 * assessment finishes second writes it. Safe to repeat: a second call changes nothing.
 */
export async function recordAssessment(
	tx: Tx,
	input: {
		attemptId: string;
		assessor: ProofAssessor;
		model: string | null;
		promptVersion: string;
		stored: StoredAssessment;
	}
): Promise<void> {
	const { stored, ...row } = input;
	await insertProofAssessment(tx, { ...row, result: stored as unknown as Versioned });
	await finalizeProof(tx, input.attemptId);
}

/**
 * Moves an attempt on as far as its evidence allows, under a lock on the attempt, so that the
 * assessments and the self-assessment, which may finish together, do not both resolve it:
 *
 * 1. both assessments exist and there is no `ai` verdict yet: write it (inconclusive when they
 *    disagree on pass or fail, or when one of the assessors failed);
 * 2. an `ai` and a `self` verdict exist and the attempt is pending: resolve it.
 */
export async function finalizeProof(tx: Tx, attemptId: string): Promise<void> {
	const attempt = await lockAttempt(tx, attemptId);
	if (!attempt || attempt.outcome !== 'pending') return;
	const item = await findServerItem(tx, attempt.itemId);
	const rubric = item ? rubricOfItem(item.key.checkerSpec) : null;
	if (!rubric) return;

	let verdicts = await listVerdicts(tx, attemptId);
	if (!verdicts.some((verdict) => verdict.source === 'ai')) {
		const rows = await listProofAssessments(tx, attemptId);
		const grader = rows.find((row) => row.assessor === 'grader');
		const validator = rows.find((row) => row.assessor === 'validator');
		if (!grader || !validator) return;
		const first = grader.result as unknown as StoredAssessment;
		const second = validator.result as unknown as StoredAssessment;
		if (first.status !== 'ok' || second.status !== 'ok') {
			await addVerdict(tx, {
				attemptId,
				source: 'ai',
				outcome: 'inconclusive',
				detail: { schema_version: 1, reason: 'assessor_failed', assessments: [first, second] },
				engineVersion: PROOFS_ENGINE
			});
		} else {
			const combined = combineAssessments(rubric, first, second);
			await addVerdict(tx, {
				attemptId,
				source: 'ai',
				outcome: combined.outcome,
				...(combined.score === null ? {} : { score: combined.score }),
				detail: {
					schema_version: 1,
					reason: combined.agreed ? 'agreed' : 'disagreed',
					agreed: combined.agreed,
					points: combined.points,
					total_points: rubric.totalPoints,
					assessments: [first, second]
				},
				engineVersion: PROOFS_ENGINE
			});
		}
		verdicts = await listVerdicts(tx, attemptId);
	}
	if (
		verdicts.some((verdict) => verdict.source === 'ai') &&
		verdicts.some((verdict) => verdict.source === 'self')
	) {
		await resolveAttemptAndUpdateState(tx, attemptId);
	}
}

/**
 * Records what the learner ticked, once. The self verdict is written before the AI verdict is
 * shown (the page hides the latter until this exists). A second call changes nothing.
 */
export async function recordSelfAssessment(
	db: Executor,
	attemptId: string,
	ticked: readonly string[]
): Promise<boolean> {
	return db.transaction(async (tx) => {
		const attempt = await lockAttempt(tx, attemptId);
		if (!attempt || attempt.outcome !== 'pending') return false;
		const item = await findServerItem(tx, attempt.itemId);
		const rubric = item ? rubricOfItem(item.key.checkerSpec) : null;
		if (!rubric) return false;
		if ((await listVerdicts(tx, attemptId)).some((verdict) => verdict.source === 'self')) {
			return false;
		}
		const own = selfVerdict(rubric, ticked);
		await addVerdict(tx, {
			attemptId,
			source: 'self',
			outcome: own.outcome,
			score: own.score,
			detail: { schema_version: 1, reason: 'ticked', ticked: own.ticked, points: own.points },
			engineVersion: PROOFS_ENGINE
		});
		await finalizeProof(tx, attemptId);
		return true;
	});
}

/** The scored assessment of one grader reply for an answer. */
export const scoreReply = (
	rubric: Rubric,
	answer: string,
	criteria: { id: string; met: boolean; quote: string | null }[]
): StoredAssessment => ({
	schema_version: 1,
	status: 'ok',
	...scoreAssessment(rubric, answer, criteria)
});

/** The most characters of a proof that is accepted. */
export const MAX_PROOF_CHARS = 20_000;

export class ProofError extends Error {
	constructor(readonly code: 'not_a_proof' | 'too_long') {
		super(code);
		this.name = 'ProofError';
	}
}

export interface SubmittedProof {
	attemptId: string;
	/** False for an answer below the minimum length: it got zero by rule and no model is asked. */
	needsAssessment: boolean;
}

/**
 * Stores a free-text proof as a pending attempt in check mode; only a proof of a check template
 * that is not held out (a probe, a practice task or a held-out mock proof is `not_a_proof`). An empty answer or one below the
 * minimum length gets its zero `ai` verdict right away, before any model is called; the caller
 * queues the two assessments for every other answer.
 */
export async function submitProof(
	db: Executor,
	input: {
		userId: string;
		courseId: string;
		itemId: string;
		text: string;
		confidence?: number;
		durationMs?: number;
	}
): Promise<SubmittedProof> {
	if (input.text.length > MAX_PROOF_CHARS) throw new ProofError('too_long');
	const item = await findServerItem(db, input.itemId);
	const rubric = item ? rubricOfItem(item.key.checkerSpec) : null;
	if (
		!item ||
		item.courseId !== input.courseId ||
		item.answerType !== 'proof' ||
		item.status !== 'active' ||
		!rubric ||
		// The attempt is a counted check: only a check item that is not held out may be one.
		!(await servesAsCheck(db, item))
	) {
		throw new ProofError('not_a_proof');
	}
	const short = belowMinimum(rubric, input.text);
	return db.transaction(async (tx) => {
		const attempt = await createAttempt(tx, {
			userId: input.userId,
			courseId: input.courseId,
			itemId: input.itemId,
			mode: 'check',
			modality: 'text',
			answer: {
				schema_version: 1,
				value: input.text,
				display: [{ kind: 'text', text: input.text }]
			},
			...(input.confidence === undefined ? {} : { confidence: input.confidence }),
			...(input.durationMs === undefined ? {} : { durationMs: input.durationMs })
		});
		if (short) await recordZeroByRule(tx, attempt.id, rubric);
		return { attemptId: attempt.id, needsAssessment: !short };
	});
}
