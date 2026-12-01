import type { Prompt } from './define';
import { ingestTranscribePage } from './prompts/ingest-transcribe-page';
import { ingestExtractTasks } from './prompts/ingest-extract-tasks';
import { ingestSkillCandidates } from './prompts/ingest-skill-candidates';
import { ingestSkillConsolidate } from './prompts/ingest-skill-consolidate';
import { ingestSkillEdges } from './prompts/ingest-skill-edges';
import { ingestSkillMisconceptions } from './prompts/ingest-skill-misconceptions';
import { ingestMapTasks } from './prompts/ingest-map-tasks';
import { factoryTemplate } from './prompts/factory-template';
import { factoryOrigin } from './prompts/factory-origin';
import { factoryBlindSolve } from './prompts/factory-blind-solve';
import { factoryReviewText } from './prompts/factory-review-text';
import { adminSlotTest } from './prompts/admin-slot-test';
import { assessProof } from './prompts/assess-proof';
import { courseUnits } from './prompts/course-units';
import { explainAttempt } from './prompts/explain-attempt';
import { handwritingTranscribe } from './prompts/handwriting-transcribe';
import {
	leanBackTranslateClaims,
	leanBackTranslateStatement,
	leanCompareSteps,
	leanFormaliseStatement,
	leanListDifferences,
	leanProveStatement,
	leanProveStep,
	leanRepairClaim,
	leanSplitProof,
	leanTranslateSteps
} from './prompts/lean';
import { tutorPractice } from './prompts/tutor-practice';

/** Every prompt, by id. A prompt that is not listed here has no version lock and is not shipped. */
export const prompts = {
	[adminSlotTest.id]: adminSlotTest,
	[assessProof.id]: assessProof,
	[courseUnits.id]: courseUnits,
	[explainAttempt.id]: explainAttempt,
	[ingestTranscribePage.id]: ingestTranscribePage,
	[ingestExtractTasks.id]: ingestExtractTasks,
	[ingestSkillCandidates.id]: ingestSkillCandidates,
	[ingestSkillConsolidate.id]: ingestSkillConsolidate,
	[ingestSkillEdges.id]: ingestSkillEdges,
	[ingestSkillMisconceptions.id]: ingestSkillMisconceptions,
	[ingestMapTasks.id]: ingestMapTasks,
	[handwritingTranscribe.id]: handwritingTranscribe,
	[leanSplitProof.id]: leanSplitProof,
	[leanTranslateSteps.id]: leanTranslateSteps,
	[leanRepairClaim.id]: leanRepairClaim,
	[leanBackTranslateClaims.id]: leanBackTranslateClaims,
	[leanCompareSteps.id]: leanCompareSteps,
	[leanProveStep.id]: leanProveStep,
	[leanFormaliseStatement.id]: leanFormaliseStatement,
	[leanProveStatement.id]: leanProveStatement,
	[leanBackTranslateStatement.id]: leanBackTranslateStatement,
	[leanListDifferences.id]: leanListDifferences,
	[factoryTemplate.id]: factoryTemplate,
	[factoryOrigin.id]: factoryOrigin,
	[factoryBlindSolve.id]: factoryBlindSolve,
	[factoryReviewText.id]: factoryReviewText,
	[tutorPractice.id]: tutorPractice
} as const satisfies Record<string, Prompt>;

export type PromptId = keyof typeof prompts;
