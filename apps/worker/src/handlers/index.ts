import { parseEnv } from '@teach/config';
import type { jobDefinitions } from '@teach/jobs';
import type { JobHandlers } from '../handler';
import { exportHandler, exportSweepHandler } from './account-export';
import { explainHandler } from './explain';
import { createFactoryHandlers, defaultFactoryRuntime } from './factory';
import { createCourseProcessedHandler } from './course-mail';
import { flagsRecomputeHandler } from './flags-recompute';
import { createIngestHandlers, defaultIngestRuntime } from './ingest';
import { recomputeHandler } from './recompute';
import { retentionHandler, transcribeHandler } from './handwriting';
import { reminderSweepHandler } from './reminder';
import { proofAssessHandler } from './proof-assess';
import { leanAttemptHandler, leanStatementHandler } from './lean';
import { workerMailer } from './mailer';
import { selftestHandler } from './selftest';
import { studyCheckHandler } from './study-check';
import { createUnitsHandler } from './units';

/** The handler of every kind in `jobDefinitions`. A kind without one does not compile. */
const ingestRuntime = defaultIngestRuntime();

export const handlers: JobHandlers<typeof jobDefinitions> = {
	'account.export': exportHandler,
	'account.export.sweep': exportSweepHandler,
	'explain.attempt': explainHandler,
	'handwriting.retention': retentionHandler,
	'handwriting.transcribe': transcribeHandler,
	'reminder.sweep': reminderSweepHandler,
	'proof.assess': proofAssessHandler,
	'lean.attempt.check': leanAttemptHandler,
	'lean.statement.author': leanStatementHandler,
	'flags.recompute': flagsRecomputeHandler,
	'study.check': studyCheckHandler,
	'course.recompute': recomputeHandler,
	'system.selftest': selftestHandler,
	'mail.course-processed': createCourseProcessedHandler({
		mailer: () => workerMailer(),
		origin: () => parseEnv(process.env, ['ORIGIN']).ORIGIN
	}),
	...createIngestHandlers(ingestRuntime),
	...createFactoryHandlers(defaultFactoryRuntime(ingestRuntime)),
	'factory.units': createUnitsHandler(ingestRuntime)
};
