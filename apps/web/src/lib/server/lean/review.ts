import { error, fail } from '@sveltejs/kit';
import type { PolicyParams } from '@teach/core';
import {
	approveFormalStatement,
	findFormalStatementById,
	formalStatementCourse,
	getPolicy,
	latestGoldenRun,
	leanCoverage,
	LearningError,
	listFormalStatements,
	recordAudit,
	rejectFormalStatement,
	type Db,
	type FormalStatement
} from '@teach/db';
import type { SafeHtml } from '#lib/safe-html.ts';
import { requireSourceManager, isId, type CourseEvent } from '../courses/access.ts';
import { renderMarkdown, type ContentLanguage } from '../markdown.ts';

export interface ReviewDeps {
	db: Db;
	/** Queues authoring steps A1 to A5 for a template again. */
	enqueueAuthoring(input: {
		templateId: string;
		courseId: string;
		userId: string;
		locale: ContentLanguage;
		meantTrivial: boolean;
	}): Promise<void>;
}

export interface StatementRow {
	id: string;
	status: FormalStatement['status'];
	/** A stable word of the protocol: why it is unavailable, or `flagged`. */
	reason: string | null;
	flags: string[];
	differences: string[];
	originalHtml: SafeHtml;
	backTranslationHtml: SafeHtml | null;
	leanSource: string | null;
	imports: string[];
	referenceProof: string | null;
	toolchain: string | null;
	mathlibRev: string | null;
	/** Only a statement that passed A1 to A5 can be approved. */
	canDecide: boolean;
	canAuthorAgain: boolean;
}

export interface ReviewPage {
	course: { id: string; title: string };
	statements: StatementRow[];
	coverage: {
		proofTemplates: number;
		templatesWithApproved: number;
		proofAttempts: number;
		attemptsLeanDecided: number;
	};
	gate: {
		/** The policy of the course: whether a `lean` verdict counts in the resolution rules. */
		counts: boolean;
		lastRun: { passes: boolean; kernel: string; at: string } | null;
	};
}

const language = (locale: string): ContentLanguage => (locale === 'de' ? 'de' : 'en');

function stringsOf(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((entry): entry is string => typeof entry === 'string')
		: [];
}

/** The statements of a course for the people who build it, with the coverage and the state of the gate. */
export async function loadStatementReview(
	deps: ReviewDeps,
	event: CourseEvent,
	courseId: string
): Promise<ReviewPage> {
	const { membership } = await requireSourceManager(deps.db, event, courseId);
	const course = membership.course;
	const lang = language(course.locale);
	const [rows, coverage, policy, run] = await Promise.all([
		listFormalStatements(deps.db, course.id),
		leanCoverage(deps.db, course.id),
		getPolicy(deps.db, course.policyVersion),
		latestGoldenRun(deps.db)
	]);
	const statements = rows.map(({ statement, promptTemplateMd }): StatementRow => {
		const checks = (statement.checks ?? {}) as Record<string, unknown>;
		return {
			id: statement.id,
			status: statement.status,
			reason: statement.reason,
			flags: stringsOf(checks.flags),
			differences: stringsOf(checks.differences),
			originalHtml: renderMarkdown(statement.statementMd || promptTemplateMd, lang),
			backTranslationHtml: statement.backTranslationMd
				? renderMarkdown(statement.backTranslationMd, lang)
				: null,
			leanSource: statement.leanSource,
			imports: statement.imports,
			referenceProof: statement.referenceProof,
			toolchain: statement.toolchain,
			mathlibRev: statement.mathlibRev,
			canDecide: statement.status === 'verified',
			canAuthorAgain: statement.status !== 'approved'
		};
	});
	return {
		course: { id: course.id, title: course.title },
		statements,
		coverage,
		gate: {
			counts: (policy?.params as PolicyParams | undefined)?.resolution.lean_gate_passed === true,
			lastRun: run
				? { passes: run.passes, kernel: run.kernel, at: run.createdAt.toISOString() }
				: null
		}
	};
}

function field(data: FormData, name: string): string {
	const value = data.get(name);
	return typeof value === 'string' ? value : '';
}

/** The statement of the form, if it belongs to this course. Any other id is the same 404. */
async function statementOf(deps: ReviewDeps, courseId: string, data: FormData) {
	const id = field(data, 'statementId');
	if (!isId(id) || (await formalStatementCourse(deps.db, id)) !== courseId) error(404, 'Not found');
	const statement = await findFormalStatementById(deps.db, id);
	if (!statement) error(404, 'Not found');
	return statement;
}

/**
 * A6: a person compares the original with the back-translation and approves, or says that the
 * statement does not say what the lecturer meant. Both are recorded in the audit log, because
 * an approved statement is what Lean verdicts are about.
 */
export async function decideStatementAction(
	deps: ReviewDeps,
	event: CourseEvent,
	courseId: string
) {
	const { user } = await requireSourceManager(deps.db, event, courseId);
	const data = await event.request.formData();
	const statement = await statementOf(deps, courseId, data);
	const decision = field(data, 'decision');
	if (decision !== 'approve' && decision !== 'reject')
		return fail(400, { form: 'decide' as const, problem: 'invalid' as const });
	try {
		if (decision === 'approve') await approveFormalStatement(deps.db, statement.id, user.id);
		else await rejectFormalStatement(deps.db, statement.id);
	} catch (cause) {
		if (cause instanceof LearningError)
			return fail(409, { form: 'decide' as const, problem: 'state' as const });
		throw cause;
	}
	await recordAudit(deps.db, {
		actorId: user.id,
		action: decision === 'approve' ? 'lean.statement.approved' : 'lean.statement.rejected',
		entityType: 'formal_statement',
		entityId: statement.id,
		detail: {
			courseId,
			templateId: statement.templateId,
			toolchain: statement.toolchain,
			mathlibRev: statement.mathlibRev
		}
	});
	return { form: 'decide' as const, decision };
}

/** Authoring steps A1 to A5 once more, for a statement that is not approved. */
export async function authorAgainAction(deps: ReviewDeps, event: CourseEvent, courseId: string) {
	const { user, membership } = await requireSourceManager(deps.db, event, courseId);
	const data = await event.request.formData();
	const statement = await statementOf(deps, courseId, data);
	if (statement.status === 'approved')
		return fail(409, { form: 'again' as const, problem: 'state' as const });
	await deps.enqueueAuthoring({
		templateId: statement.templateId,
		courseId,
		userId: user.id,
		locale: language(membership.course.locale),
		meantTrivial: statement.meantTrivial
	});
	return { form: 'again' as const };
}
