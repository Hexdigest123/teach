/**
 * The vocabulary of courses, items, attempts and verdicts. The database keeps each list as a
 * check constraint on a text column, so the lists here are the only place a value is added.
 */

export const courseStatuses = ['draft', 'processing', 'review', 'active', 'archived'] as const;
export type CourseStatus = (typeof courseStatuses)[number];

export const skillKinds = ['procedural', 'conceptual', 'proof'] as const;
export type SkillKind = (typeof skillKinds)[number];

/**
 * The kind of one task: conceptual (explain, decide, justify) or procedural (compute, derive).
 * Practice alternates them; a generated item states it as `params.kind`.
 */
export const taskKinds = ['conceptual', 'procedural'] as const;
export type TaskKind = (typeof taskKinds)[number];

/** The highest cognitive level old exams ask for. */
export const targetLevels = ['recall', 'apply', 'analyse'] as const;
export type TargetLevel = (typeof targetLevels)[number];

export const skillStatuses = ['draft', 'approved', 'retired'] as const;
export type SkillStatus = (typeof skillStatuses)[number];

/** How a skill takes part in a template or an item. */
export const skillRoles = ['primary', 'secondary'] as const;
export type SkillRole = (typeof skillRoles)[number];

/**
 * What the learner fills in. One value per answer input of the session player; the checker
 * primitive that judges it is named in the checker specification of the item.
 */
export const answerTypes = [
	'math',
	'matrix',
	'set',
	'steps',
	'choice',
	'ordering',
	'gaps',
	'code',
	/** A free-text proof, judged against a rubric (docs/07, tier 3). Answered on its own screen. */
	'proof'
] as const;
export type AnswerType = (typeof answerTypes)[number];

export const templatePurposes = ['probe', 'worked_example', 'practice', 'check'] as const;
export type TemplatePurpose = (typeof templatePurposes)[number];

export const templateStatuses = [
	'draft',
	'validated',
	'rejected',
	'approved',
	'suspended',
	'retired'
] as const;
export type TemplateStatus = (typeof templateStatuses)[number];

export const templateCreators = ['model', 'user'] as const;
export type TemplateCreator = (typeof templateCreators)[number];

export const itemSources = ['generated', 'sheet', 'exam', 'manual'] as const;
export type ItemSource = (typeof itemSources)[number];

export const itemStatuses = ['draft', 'active', 'suspended', 'retired'] as const;
export type ItemStatus = (typeof itemStatuses)[number];

/** The mode of a session and of the attempts in it. */
export const attemptModes = ['diagnose', 'introduce', 'practice', 'check', 'mock'] as const;
export type AttemptMode = (typeof attemptModes)[number];

/** Modes in which an item is answered at most once per session. */
export const singleAnswerModes = ['diagnose', 'check', 'mock'] as const;

export const modalities = ['math', 'choice', 'code', 'photo', 'text'] as const;
export type Modality = (typeof modalities)[number];

/** The four steps of stated confidence: guessing, unsure, fairly sure, certain. */
export const confidenceLevels = [1, 2, 3, 4] as const;
export type Confidence = (typeof confidenceLevels)[number];

/** The highest rung of the hint ladder; rung 0 is no hint. */
export const MAX_HINT_RUNG = 4;

export const verdictSources = ['cas', 'tests', 'lean', 'key', 'ai', 'self'] as const;
export type VerdictSource = (typeof verdictSources)[number];

/** What one verdict says. Never `pending`: a verdict exists because something was decided. */
export const verdictOutcomes = ['correct', 'incorrect', 'partial', 'inconclusive'] as const;
export type VerdictOutcome = (typeof verdictOutcomes)[number];

/** The outcome of an attempt: `pending` until the verdicts are resolved. */
export const attemptOutcomes = ['pending', ...verdictOutcomes] as const;
export type AttemptOutcome = (typeof attemptOutcomes)[number];

/** Where an outcome came from: a verdict source, or the agreement of an AI and a self verdict. */
export const AI_AND_SELF = 'ai+self';
export const outcomeSources = [...verdictSources, AI_AND_SELF] as const;
export type OutcomeSource = (typeof outcomeSources)[number];
