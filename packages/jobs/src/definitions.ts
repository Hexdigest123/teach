import { z } from 'zod';
import { accountExportBuild, accountExportSweep } from './account-definitions';
import { defineJob, defineJobs } from './definition';
import { flagsRecompute } from './flag-definitions';
import {
	factoryCourse,
	factoryGenerateSkill,
	factoryValidateTemplate,
	factoryUnits,
	factoryVariants
} from './factory-definitions';
import {
	ingestDraftGraph,
	ingestExtractTasks,
	ingestMapTasks,
	ingestParse,
	ingestSegment,
	mailCourseProcessed
} from './ingest-definitions';

/**
 * A job that does nothing useful and takes `steps` steps of `stepMs` each, reporting progress
 * after every one. It lets an operator, and the tests, see that the queue, the worker and the
 * event stream work end to end. `token` tells two runs apart.
 */
export const selftest = defineJob({
	kind: 'system.selftest',
	queue: 'schedule',
	entityType: 'system',
	input: z.object({
		token: z.string().min(1).max(64),
		steps: z.number().int().min(1).max(60).default(3),
		stepMs: z.number().int().min(0).max(10_000).default(100)
	}),
	retry: { attempts: 3, delayMs: 1_000 }
});

/**
 * The explanation that follows a verdict (CHK-6): the explainer slot writes it to `feedback`.
 * The same attempt and language is one row, so a second enqueue changes nothing. Enqueue it with
 * the learner as `userId`, so that their channel hears `job.succeeded` and fetches the text.
 */
export const explainAttempt = defineJob({
	kind: 'explain.attempt',
	queue: 'verdict',
	entityType: 'attempt',
	input: z.object({
		attemptId: z.uuid(),
		locale: z.enum(['de', 'en']).default('de')
	}),
	retry: { attempts: 3, delayMs: 2_000 }
});

/**
 * The check of an answer that could not be decided within the request: the verifier or the
 * runner was busy or not reachable. The job runs the check again with more time, writes the
 * verdict and resolves the attempt; the learner hears of it on the event stream of their own
 * channel. The last try writes an inconclusive verdict rather than leaving the attempt open.
 */
export const studyCheck = defineJob({
	kind: 'study.check',
	queue: 'verdict',
	entityType: 'attempt',
	input: z.object({ attemptId: z.uuid() }),
	retry: { attempts: 4, delayMs: 1_000 }
});

/**
 * Derives the skill states of a course again from the attempt log: after a new policy version,
 * an accepted appeal, or as the nightly consistency check (`check` reports and writes nothing).
 * One learner, or every learner with attempts in the course. The same input is the same job.
 */
export const courseRecompute = defineJob({
	kind: 'course.recompute',
	queue: 'schedule',
	entityType: 'course',
	input: z.object({
		courseId: z.string().uuid(),
		userId: z.string().uuid().optional(),
		mode: z.enum(['rebuild', 'check']),
		policyVersion: z.number().int().min(1).optional(),
		/** Tells two runs of the same work apart, such as the id of the policy change. */
		reason: z.string().min(1).max(64).default('manual')
	}),
	retry: { attempts: 3, delayMs: 2_000 }
});

/**
 * The reading of a photographed answer (CHK-5): the vision slot transcribes the pages of one
 * capture into the structure of the item. `captureId` is the id of the first page. The learner
 * hears `job.succeeded` and fetches the transcription to confirm it.
 */
export const handwritingTranscribe = defineJob({
	kind: 'handwriting.transcribe',
	queue: 'verdict',
	entityType: 'attempt_asset',
	input: z.object({ captureId: z.uuid() }),
	retry: { attempts: 3, delayMs: 2_000 }
});

/**
 * Removes the photos of handwriting that are past their time (docs/08: 90 days after the
 * confirmation). `day` is the date the run is for, so that one day is one run.
 */
export const handwritingRetention = defineJob({
	kind: 'handwriting.retention',
	queue: 'schedule',
	entityType: 'system',
	input: z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
	retry: { attempts: 3, delayMs: 60_000 }
});

/**
 * The daily reminder (NTF-2): looks at every person who has the reminder on and sends the mail
 * of the day to those whose chosen time has come and who have checks due. `slot` is the quarter
 * of an hour in UTC the sweep is for (`2026-12-01T17:15`), so that a slot is run once however
 * often it is enqueued; a person gets at most one mail per local day whatever the slots are.
 */
export const reminderSweep = defineJob({
	kind: 'reminder.sweep',
	queue: 'mail',
	entityType: 'system',
	input: z.object({ slot: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/) }),
	retry: { attempts: 3, delayMs: 30_000 }
});

/**
 * One of the two independent assessments of a free-text proof against its rubric (PRF-2). The
 * `grader` and the `validator` slot each run their own job and never see the other's reply; the
 * second to finish writes the `ai` verdict. Enqueue with the learner as `userId`.
 */
export const assessProof = defineJob({
	kind: 'proof.assess',
	queue: 'verdict',
	entityType: 'attempt',
	input: z.object({
		attemptId: z.uuid(),
		assessor: z.enum(['grader', 'validator'])
	}),
	retry: { attempts: 3, delayMs: 2_000 }
});

/**
 * Authoring steps A1 to A5 for the Lean statement of one proof template (docs/07). The result
 * is a `formal_statement` row in `verified` or `unavailable`; a person approves it (A6) on
 * the review screen. Running it again replaces everything but an approved statement.
 */
export const leanStatementAuthor = defineJob({
	kind: 'lean.statement.author',
	queue: 'generate',
	entityType: 'template',
	input: z.object({
		templateId: z.uuid(),
		locale: z.enum(['de', 'en']).default('de'),
		meantTrivial: z.boolean().default(false)
	}),
	retry: { attempts: 3, delayMs: 10_000 }
});

/**
 * Attempt steps T1 to T7 for a free-text proof against the approved statement of its template.
 * Writes a `lean` verdict and leaves resolving the attempt to the caller, who waits for the
 * verdicts of its other sources first (see `resolveAttempt`). A service that cannot be reached
 * makes the job try again; Lean's own failures are an `inconclusive` verdict, never a pass.
 */
export const leanAttemptCheck = defineJob({
	kind: 'lean.attempt.check',
	queue: 'verdict',
	entityType: 'attempt',
	input: z.object({
		attemptId: z.uuid(),
		locale: z.enum(['de', 'en']).default('de')
	}),
	retry: { attempts: 3, delayMs: 15_000 }
});

/**
 * Every kind of job the product runs. Later milestones add theirs here (ingestion, generation,
 * validation, verdicts, mail) and a handler for each in apps/worker.
 */
export const jobDefinitions = defineJobs(
	selftest,
	explainAttempt,
	studyCheck,
	ingestParse,
	ingestSegment,
	ingestExtractTasks,
	ingestDraftGraph,
	ingestMapTasks,
	courseRecompute,
	handwritingTranscribe,
	handwritingRetention,
	reminderSweep,
	assessProof,
	leanStatementAuthor,
	leanAttemptCheck,
	factoryCourse,
	factoryGenerateSkill,
	factoryValidateTemplate,
	factoryVariants,
	factoryUnits,
	mailCourseProcessed,
	flagsRecompute,
	accountExportBuild,
	accountExportSweep
);
export type JobKind = keyof typeof jobDefinitions;
