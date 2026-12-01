export { createDb, ping } from './client';
export { countTables, databaseContents, serverMajorVersion } from './inspect';
export { queueDepth } from './operations';
export type { QueueDepth } from './operations';
export type { Contents } from './inspect';
export type { Db, DbHandle, Executor, Tx } from './client';
export {
	auditSorts,
	listAuditActions,
	listAuditEntries,
	queryAuditTable,
	recordAudit
} from './queries/audit';
export type {
	AuditEntry,
	AuditFilter,
	AuditListItem,
	AuditPage,
	AuditSort,
	AuditTableFilter
} from './queries/audit';
export { DEFAULT_TABLE_PAGE_SIZE, MAX_TABLE_PAGE_SIZE, placePage } from './queries/table';
export type { TablePage, TableRequest } from './queries/table';
export {
	acceptInvitation,
	countPendingInvitations,
	createInvitation,
	findInvitationByToken,
	findPendingInvitation,
	hashInvitationToken,
	InvitationError,
	invitationSorts,
	listInvitationPage,
	listInvitations,
	queryInvitationTable,
	resendInvitation,
	revokeInvitation
} from './queries/invitation';
export type {
	AcceptedInvitation,
	AcceptOptions,
	Actor,
	InvitationErrorCode,
	InvitationListFilter,
	InvitationListItem,
	InvitationPage,
	InvitationRecord,
	InvitationSort,
	InvitationTableFilter,
	NewInvitation
} from './queries/invitation';
export {
	countJobRunsByStatus,
	getJobRun,
	insertJobRun,
	listUnfinishedJobRuns,
	markJobRunFailed,
	markJobRunRetrying,
	markJobRunSucceeded,
	requeueFailedJobRun,
	startJobRun
} from './queries/job-run';
export type { JobRun, NewJobRun } from './queries/job-run';
export {
	findPasskeyCredential,
	listPasskeyCredentials,
	listPasskeys,
	PasskeyError,
	removePasskey,
	renamePasskey,
	setPasskeyCounter
} from './queries/passkey';
export type { PasskeyCredential, PasskeyErrorCode, PasskeySummary } from './queries/passkey';
export {
	addFeedback,
	addVerdict,
	createAttempt,
	findAttempt,
	isSingleAnswerMode,
	listFeedback,
	listItemAttempts,
	listSessionAttempts,
	listVerdicts,
	resolveAttempt
} from './queries/attempt';
export type {
	Attempt,
	Feedback,
	NewAttempt,
	NewFeedback,
	NewVerdict,
	ResolveOptions,
	ResolvedAttempt,
	Verdict
} from './queries/attempt';
export { explanationJobState, findSessionItemAttempt, settleAttempt } from './queries/check';
export type { ExplanationJobState, SettledAttempt } from './queries/check';
export {
	createCourse,
	findCourse,
	listCoursesOwnedBy,
	setCourseStatus,
	softDeleteCourse
} from './queries/course';
export type { Course, NewCourse } from './queries/course';
export {
	createItem,
	findClientItem,
	findServerItem,
	listServerItems,
	setItemSkills,
	setItemStatus,
	toServerItem
} from './queries/item';
export type { ItemFilter, ItemRow, NewItem } from './queries/item';
export {
	createItemTemplate,
	findItemTemplate,
	listItemTemplates,
	listTemplateSkills,
	setItemTemplateStatus,
	setTemplateSkills
} from './queries/item-template';
export type { ItemTemplate, NewItemTemplate, SkillLink } from './queries/item-template';
export {
	activateCourse,
	coverageInputs,
	existingVariants,
	factoryChunks,
	factoryMisconceptions,
	factorySkills,
	factoryTasks,
	insertVariants,
	skillTemplates,
	variantCounts
} from './queries/factory';
export type {
	FactoryChunk,
	FactoryMisconception,
	FactorySkill,
	FactoryTask,
	NewVariant,
	SkillTemplate,
	VariantCount
} from './queries/factory';
export { LearningError } from './queries/learning-error';
export type { LearningErrorCode } from './queries/learning-error';
export { getLatestPolicy, getPolicy, insertPolicy } from './queries/policy';
export { lastExposureTimes, listSeenItemIds, recordExposure } from './queries/item-exposure';
export type { NewPolicy, Policy } from './queries/policy';
export {
	assertSkillsInCourse,
	createSkill,
	findSkill,
	findSkillBySlug,
	listSkills,
	setSkillStatus
} from './queries/skill';
export type { NewSkill, Skill } from './queries/skill';
export {
	checkSkillStates,
	coursePolicyVersion,
	findSkillState,
	listDueSkillStates,
	listReviewLog,
	listSkillStates,
	loadCourseSnapshot,
	loadSkillLog,
	rebuildSkillStates,
	rebuildStaleSkillStates,
	resolveAttemptAndUpdateState,
	runRecomputeJob,
	saveSkillStates
} from './queries/skill-state';
export type {
	ConsistencyReport,
	CourseSettings,
	LogFilter,
	RebuildResult,
	RecomputeJobInput,
	RecomputeJobResult,
	ResolvedWithState,
	ReviewLogRow,
	SkillStateRow
} from './queries/skill-state';
export {
	findLatestSessionOfMode,
	listApprovedRequires,
	listAttemptedItemIds,
	listItemUses,
	setSessionPlan
} from './queries/diagnosis';
export type { ItemUse } from './queries/diagnosis';
export { diagnosisValidationByKind, listMisconceptionLabels } from './queries/diagnosis-result';
export type { ValidationTally } from './queries/diagnosis-result';
export {
	endStudySession,
	findFollowerSession,
	findStudySession,
	listStudySessions,
	startFollowerSession,
	startStudySession
} from './queries/study-session';
export type { NewStudySession, StudySession } from './queries/study-session';
export {
	findMisconceptionLabel,
	listActiveItemsWithPurpose,
	servesAsCheck
} from './queries/check-pool';
export type { PoolItemRow } from './queries/check-pool';
export {
	appendPlanItem,
	attemptXp,
	climbHint,
	findOpenSession,
	findPassage,
	lastAttemptTimes,
	listActiveItemsWithSkill,
	listActiveProofItems,
	listSkillItemAnswers,
	listSkillPassages,
	listSkillPracticeItems,
	loadComposerState,
	loadPracticeHistory,
	loadStudySettings,
	markTutored,
	moveSessionCursor,
	recordExplanation,
	replacePlan,
	sessionXp
} from './queries/study';
export type {
	ActiveItemRow,
	ComposerState,
	ItemAnswerRow,
	PassageRow,
	PracticeCandidateRow,
	PracticeHistory,
	StudySettings
} from './queries/study';
export {
	changeUserEmail,
	countUsers,
	findUserByEmail,
	findUserById,
	hasAdmin,
	listUserIds,
	listUsers,
	setUserRole,
	UserError
} from './queries/user';
export type {
	UserCounts,
	UserErrorCode,
	UserListFilter,
	UserListItem,
	UserSummary
} from './queries/user';
export * as schema from './schema';
export type { JobStatus, ProofAssessor, Versioned } from './schema';
export {
	budgetStandings,
	clearModelSlot,
	getModelSlot,
	insertLlmCall,
	listBudgets,
	listLlmCalls,
	listModelSlots,
	LlmQueryError,
	monthBounds,
	removeBudget,
	setBudget,
	setModelSlot,
	spentInMonth,
	usageInMonth
} from './queries/llm';
export type {
	Budget,
	BudgetStanding,
	LlmCallRow,
	LlmErrorCode,
	ModelSlot,
	NewLlmCall,
	SpendScope,
	UsageRow
} from './queries/llm';
export {
	budgetScopes,
	jobStatuses,
	llmCallStatuses,
	modelRoles,
	providerKinds,
	type BudgetScope,
	type LlmCallStatus,
	type ModelRole,
	type ProviderKind
} from './schema';
export {
	applyAttemptXp,
	applyChestXp,
	applyFinishedSession,
	gamePolicyVersion,
	getGameState,
	listBadges,
	listXpEvents,
	loadGameLog,
	loadRulesFor,
	rebuildGame,
	recordResolvedAttempt,
	refreshBadges,
	setGameMode,
	setSoundEffects,
	settleQuests
} from './queries/game';
export type { BadgeAwardRow, GameOptions, GameStateRecord, XpEventRow } from './queries/game';
export { isFirstFinishedOfDay } from './queries/session-summary';
export {
	countFinishedSession,
	dayFactsOf,
	rebuildGameOf,
	forecastCourse,
	getGameSetting,
	listDueDays,
	listGoalDays,
	listQuestKeys,
	listSkillLast,
	loadDayProgress
} from './queries/game-view';
export type { CourseForecast, DayProgress } from './queries/game-view';
export {
	addCourseMember,
	createCourseWithOwner,
	findMembership,
	listCoursesOf,
	setCourseArchived,
	setExamDate,
	sourceTotals,
	updateCourseDetails
} from './queries/course-member';
export type {
	CourseChanges,
	CourseListEntry,
	Membership,
	NewOwnedCourse,
	SourceTotals
} from './queries/course-member';
export {
	classifySourceDocument,
	deleteSourceDocument,
	findSourceDocument,
	insertSourceDocument,
	listSourceDocuments,
	setParseStatus
} from './queries/source-document';
export type { NewSourceDocument, SourceDocument } from './queries/source-document';
export {
	listBudgetRefusals,
	spendingByScope,
	usageByDay,
	usageByScope
} from './queries/admin-usage';
export type { BudgetRefusal, ScopeUsageRow, UsageDayRow } from './queries/admin-usage';
export { findExplanationInput, insertExplanationOnce } from './queries/explain';
export type { ExplanationInput, NewExplanation } from './queries/explain';
export { jobSorts, listJobKinds, queryJobTable } from './queries/job-list';
export type { JobListItem, JobSort, JobTableFilter } from './queries/job-list';
export {
	createManualItem,
	itemSorts,
	listItemSkillLinks,
	queryItemTable,
	querySkillTable,
	queryTemplateTable,
	reviewManualItem,
	reviewTemplate,
	saveValidationReport,
	skillSorts,
	templateSorts,
	updateItemTemplate,
	updateManualItem,
	updateSkill
} from './queries/authoring';
export type {
	ItemReview,
	ItemSort,
	ItemTableFilter,
	ItemTableRow,
	ManualItemChanges,
	ManualItemInput,
	SkillChanges,
	SkillRow,
	SkillSort,
	SkillTableFilter,
	TemplateChanges,
	TemplateReview,
	TemplateRow,
	TemplateSort,
	TemplateTableFilter
} from './queries/authoring';
export { violatedConstraint } from './queries/errors';
export {
	chunksForDrafting,
	chunksForPipeline,
	chunksWithoutEmbedding,
	correctPage,
	countPagesToCheck,
	draftableDocumentIds,
	mappingsForPipeline,
	markParseFailed,
	markParsed,
	markParsing,
	nearestChunks,
	pageCounts,
	pagesForPipeline,
	primaryTaskCounts,
	readableDocumentIds,
	reviewChunks,
	reviewChunksByIds,
	reviewMapping,
	reviewPages,
	reviewTasks,
	rowsForPairing,
	saveChunks,
	savePairing,
	saveMappingAndWeights,
	savePages,
	saveTasks,
	setChunkEmbeddings,
	tasksForMapping,
	tasksForPipeline
} from './queries/ingest';
export type {
	NewChunk,
	NewPage,
	NewTask,
	PairingRow,
	PipelineTask,
	ReviewMappingRow,
	SourceChunk,
	SourcePage,
	SourceTask,
	TaskMapping
} from './queries/ingest';
export {
	EMBEDDING_DIMENSIONS,
	documentDraft,
	misconception,
	skill,
	skillEdge,
	sourceChunk,
	sourceDocument,
	sourcePage,
	sourceTask,
	sourceTaskSkill,
	user
} from './schema';
export {
	courseSettingsFor,
	enrollmentDefaults,
	getEnrollmentSettings,
	listRequiresEdges,
	listSkillEdges,
	saveEnrollmentAccent,
	saveEnrollmentSettings
} from './queries/enrollment';
export type { EnrollmentSettings, SkillEdgeRow } from './queries/enrollment';
export { enrollmentAccents } from './schema';
export type { EnrollmentAccent } from './schema';
export {
	confirmCapture,
	countOpenCaptures,
	failTranscription,
	findAttemptAsset,
	findLatestCapture,
	insertAttemptAsset,
	listAttemptAssets,
	listCaptureAssets,
	listExpiredAssets,
	listStoredAssetsOf,
	markPhotoRemoved,
	recordTranscription,
	retryTranscription
} from './queries/attempt-asset';
export type {
	AttemptAsset,
	ExpiryCutoffs,
	NewAttemptAsset,
	TranscriptionResult
} from './queries/attempt-asset';
export type { TranscriptionStatus } from './schema';
export {
	MIN_STATISTICS_ANSWERS,
	SharingError,
	acceptCourseInvitation,
	changeMemberRole,
	claimReminder,
	confirmReminder,
	createCourseInvitation,
	defaultNotificationSettings,
	disableDailyReminder,
	findCourseInvitationByToken,
	getNotificationSettings,
	hashCourseInvitationToken,
	isOnBoard,
	isSharedCourse,
	itemStatistics,
	joinBoard,
	leaveBoard,
	listCourseInvitations,
	listCourseMembers,
	listReminderCandidates,
	loadBoardInputs,
	releaseReminder,
	removeMember,
	revokeCourseInvitation,
	setNotificationSettings
} from './queries/sharing';
export type {
	BoardInputRow,
	CourseInvitationRecord,
	CourseInvitationView,
	CourseMemberEntry,
	ItemStatistic,
	NotificationSettingsRecord,
	ReminderCandidate,
	SharingErrorCode
} from './queries/sharing';
export {
	attemptedItemIds,
	createMockExam,
	createSitting,
	finishSittingSession,
	findMockExam,
	findSitting,
	findSittingById,
	listCalibrationTaskIds,
	listGradedSittings,
	listMockExams,
	listMockParts,
	listSittingAnswers,
	loadCalibrationCounts,
	markSittingGraded,
	markSittingSubmitted,
	primarySkillsOf,
	saveSelfPoints,
	saveSittingAnswer,
	setMockExamStatus,
	skillNames
} from './queries/mock';
export type {
	MockExam,
	MockExamPart,
	MockExamSummary,
	MockSitting,
	MockSittingAnswer,
	NewMockExam,
	NewMockPart,
	NewSitting
} from './queries/mock';
export { insertProofAssessment, listProofAssessments, lockAttempt } from './queries/proof';
export type { NewProofAssessment, ProofAssessmentRow } from './queries/proof';
export {
	addGoldenRun,
	approveFormalStatement,
	findFormalStatement,
	findFormalStatementById,
	findLeanCheckInput,
	findTemplateForStatement,
	formalStatementCourse,
	latestGoldenRun,
	leanCoverage,
	listFormalStatements,
	listRecompilable,
	recordRecompile,
	rejectFormalStatement,
	saveAuthoredStatement
} from './queries/formal-statement';
export type {
	AuthoredStatement,
	FormalStatement,
	FormalStatementListRow,
	LeanCheckInput,
	LeanCoverage,
	LeanGoldenRun,
	NewGoldenRun,
	RecompilableStatement
} from './queries/formal-statement';
export {
	countFailedIngestJobs,
	countOpenIngestJobs,
	courseJobRuns,
	courseMailSentSince,
	courseSpendByJobKind,
	courseSpend,
	latestIngestJobAt
} from './queries/processing';
export type { CourseJobRow, CourseSpend } from './queries/processing';
export {
	applyItemRules,
	applyTemplateRules,
	countOpenFlags,
	createFlag,
	FLAGS_PER_DAY,
	FlagError,
	findFlagDetail,
	flagSorts,
	listFlaggedItemIds,
	queryFlagTable,
	reinstateItem,
	reinstateTemplate,
	resolveFlag
} from './queries/flag';
export type {
	CreatedFlag,
	FlagDetail,
	FlagErrorCode,
	FlagRow,
	FlagSort,
	FlagTableFilter,
	ItemFlag,
	NewFlag,
	Resolved as ResolvedFlag,
	Resolution as FlagResolution
} from './queries/flag';
export {
	applyBulkReview,
	BulkError,
	countReviewTemplates,
	countTemplateVariants,
	findBulkReview,
	listCleanTemplates,
	loadCoverageData,
	markSampleReviewed,
	queryReviewTemplates,
	rejectSampled,
	reviewSorts,
	startBulkReview
} from './queries/template-review';
export type {
	BulkErrorCode,
	BulkMember,
	BulkResult,
	BulkReview,
	CleanTemplate,
	CoverageData,
	ReviewRow,
	ReviewSort,
	ReviewTableFilter
} from './queries/template-review';
export {
	AccountDeletionBlocked,
	auditPseudonym,
	collectAccountData,
	deleteAccountData,
	listBlockingCourses,
	transferCourseOwnership
} from './queries/account-data';
export type {
	AccountData,
	AccountDeletion,
	AccountFile,
	BlockingCourse
} from './queries/account-data';
export {
	CourseReingestBlocked,
	reingestKept,
	reingestWiped,
	wipeCourseForReingest
} from './queries/course-reingest';
export type { CourseReingest } from './queries/course-reingest';
export {
	accountDataPlan,
	exportedTables,
	keptAfterDeletion,
	tablesAwaitingMerge
} from './queries/account-data-plan';
export type {
	AccountDataKind,
	AccountTableName,
	AccountTablePlan
} from './queries/account-data-plan';
export {
	deleteAccountExports,
	exportKey,
	findAccountExport,
	findAccountExportById,
	listAccountExports,
	listExpiredExports,
	markExportBuilding,
	markExportFailed,
	markExportReady,
	requestAccountExport
} from './queries/account-export';
export type { AccountExport } from './queries/account-export';
export {
	listCourseLearnerIds,
	listReviewOutcomes,
	listSittingOutcomes,
	loadCourseTraces
} from './queries/quality';
export type { CourseTraces } from './queries/quality';
export {
	chargeLlmRequest,
	deleteOldLlmRequests,
	findLlmRequest,
	holdsLease,
	recordLlmRequests,
	releaseLease,
	renewLease,
	settleLlmRequests,
	takeLease
} from './queries/llm-request';
export type { LlmRequestRow, NewLlmRequest } from './queries/llm-request';
export { lease, llmRequest } from './schema';
export type { LlmRequestMode, LlmRequestStatus, StoredModelResponse } from './schema';
export { listPathPasses, listUnits, recordPathPasses, replaceUnits } from './queries/path';
export type { DerivedUnitRef, NewPathPass, NewUnit, PathPassRow, UnitRow } from './queries/path';
export { pathPass, unit, unitSkill } from './schema';
