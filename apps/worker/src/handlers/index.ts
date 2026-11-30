import type { jobDefinitions } from '@teach/jobs';
import type { JobHandlers } from '../handler';
import { explainHandler } from './explain';
import { createFactoryHandlers, defaultFactoryRuntime } from './factory';
import { createIngestHandlers, defaultIngestRuntime } from './ingest';
import { recomputeHandler } from './recompute';
import { retentionHandler, transcribeHandler } from './handwriting';
import { reminderSweepHandler } from './reminder';
import { proofAssessHandler } from './proof-assess';
import { leanAttemptHandler, leanStatementHandler } from './lean';
import { selftestHandler } from './selftest';
import { studyCheckHandler } from './study-check';

/** The handler of every kind in `jobDefinitions`. A kind without one does not compile. */
const ingestRuntime = defaultIngestRuntime();

export const handlers: JobHandlers<typeof jobDefinitions> = {
	'explain.attempt': explainHandler,
	'handwriting.retention': retentionHandler,
	'handwriting.transcribe': transcribeHandler,
	'reminder.sweep': reminderSweepHandler,
	'proof.assess': proofAssessHandler,
	'lean.attempt.check': leanAttemptHandler,
	'lean.statement.author': leanStatementHandler,
	'study.check': studyCheckHandler,
	'course.recompute': recomputeHandler,
	'system.selftest': selftestHandler,
	...createIngestHandlers(ingestRuntime),
	...createFactoryHandlers(defaultFactoryRuntime(ingestRuntime))
};
