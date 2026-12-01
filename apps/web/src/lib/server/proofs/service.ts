import { error } from '@sveltejs/kit';
import {
	findAttempt,
	findServerItem,
	listItemAttempts,
	listProofAssessments,
	listServerItems,
	listVerdicts,
	servesAsCheck,
	type Attempt,
	type Course,
	type Db,
	type Verdict
} from '@teach/db';
import { parseRubric, type Rubric } from '@teach/proofs';
import {
	ProofError,
	proofText,
	recordSelfAssessment,
	submitProof,
	type StoredAssessment
} from '@teach/proofs/store';
import { z } from 'zod';
import type {
	CriterionResultView,
	ProofIndexPage,
	ProofOutcome,
	ProofPage,
	ProofState
} from '#lib/proofs/types.ts';
import { renderMarkdown, type ContentLanguage } from '../markdown.ts';
import { studiedCourse } from '../study/access.ts';

export interface ProofDeps {
	db: Db;
	/** Queues the two independent assessments of an attempt: the job of the learner, one per assessor. */
	enqueueAssessments(target: {
		attemptId: string;
		userId: string;
		courseId: string;
	}): Promise<void>;
}

type User = { id: string } | null;

const languageOf = (course: Pick<Course, 'locale'>): ContentLanguage =>
	course.locale === 'de' ? 'de' : 'en';

const isUuid = (value: string) => /^[0-9a-f-]{36}$/i.test(value);

/**
 * A proof the screen of proofs may show and take: answered there, it is a counted check, so only a
 * proof of a check template that is not held out. Anything else is the same 404 as an unknown item.
 */
async function rubricedItem(db: Db, courseId: string, itemId: string) {
	const item = isUuid(itemId) ? await findServerItem(db, itemId) : undefined;
	const rubric = item ? parseRubric(item.key.checkerSpec) : null;
	if (
		!item ||
		item.courseId !== courseId ||
		item.answerType !== 'proof' ||
		!rubric ||
		!(await servesAsCheck(db, item))
	) {
		error(404, 'Not found');
	}
	return { item, rubric };
}

/** The proof tasks of a course, with how the person last fared at each. */
export async function loadProofIndex(
	deps: ProofDeps,
	user: User,
	courseId: string
): Promise<ProofIndexPage> {
	const course = await studiedCourse(deps.db, user, courseId);
	const language = languageOf(course);
	const proofs = (await listServerItems(deps.db, course.id, { status: 'active' })).filter(
		(item) => item.answerType === 'proof' && parseRubric(item.key.checkerSpec)
	);
	const items = [];
	for (const item of proofs) if (await servesAsCheck(deps.db, item)) items.push(item);
	const tasks = await Promise.all(
		items.map(async (item) => {
			const latest = (await listItemAttempts(deps.db, user!.id, item.id)).find(
				(attempt) => attempt.outcome !== 'pending'
			);
			return {
				id: item.id,
				promptHtml: renderMarkdown(item.promptMd, language),
				lastOutcome: latest ? (latest.outcome as ProofOutcome) : null
			};
		})
	);
	return {
		course: { id: course.id, title: course.title, locale: course.locale },
		tasks
	};
}

const stored = (verdict: Verdict | undefined) =>
	(verdict?.detail ?? null) as {
		reason?: string;
		assessments?: StoredAssessment[];
		ticked?: string[];
	} | null;

/**
 * What the browser may know of a proof attempt. The reference solution and the rubric appear
 * only after the answer exists. The AI assessment appears only once the learner's own is
 * recorded, so that it cannot steer it.
 */
async function stateOf(
	deps: ProofDeps,
	user: { id: string },
	attempt: Attempt,
	rubric: Rubric,
	referenceMd: string | null,
	language: ContentLanguage
): Promise<ProofState> {
	const verdicts = await listVerdicts(deps.db, attempt.id);
	const self = verdicts.findLast((verdict) => verdict.source === 'self');
	const ai = verdicts.findLast((verdict) => verdict.source === 'ai');
	const base = {
		attemptId: attempt.id,
		answer: proofText(attempt.answer),
		referenceHtml: referenceMd ? renderMarkdown(referenceMd, language) : null,
		criteria: rubric.criteria.map(({ id, text, points }) => ({ id, text, points }))
	};
	if (!self) return { status: 'self', ...base };

	if (attempt.outcome === 'pending') {
		// Nothing was ever queued, or the queue was not reachable at the time: ask again.
		if (!ai && (await listProofAssessments(deps.db, attempt.id)).length === 0) {
			try {
				await deps.enqueueAssessments({
					attemptId: attempt.id,
					userId: user.id,
					courseId: attempt.courseId
				});
			} catch {
				// The page shows the wait; the next load asks again.
			}
		}
		return { status: 'waiting', ...base };
	}

	const aiDetail = stored(ai);
	const ticked = new Set(stored(self)?.ticked ?? []);
	const assessments = (aiDetail?.assessments ?? []).filter(
		(assessment): assessment is Extract<StoredAssessment, { status: 'ok' }> =>
			assessment.status === 'ok'
	);
	const results: CriterionResultView[] = base.criteria.map((criterion) => {
		const awarding = assessments
			.map((assessment) => assessment.criteria.find((c) => c.id === criterion.id))
			.filter((c) => c?.awarded === true);
		return {
			...criterion,
			self: ticked.has(criterion.id),
			awardedBy: awarding.length,
			quote: awarding[0]?.quote ?? null
		};
	});
	return {
		status: 'resolved',
		...base,
		outcome: attempt.outcome,
		source: attempt.outcomeSource === 'ai+self' ? 'ai+self' : null,
		aiOutcome: ai?.outcome ?? null,
		selfOutcome: self.outcome,
		aiReason: aiDetail?.reason ?? null,
		assessments: assessments.length,
		results,
		explanation: null
	};
}

/** The attempt of a person in a course, or a 404 that says the same for every other case. */
async function ownedAttempt(db: Db, user: { id: string }, course: Course, attemptId: string) {
	const attempt = isUuid(attemptId) ? await findAttempt(db, attemptId) : undefined;
	if (!attempt || attempt.userId !== user.id || attempt.courseId !== course.id) {
		error(404, 'Not found');
	}
	const item = await findServerItem(db, attempt.itemId);
	const rubric = item ? parseRubric(item.key.checkerSpec) : null;
	if (!item || item.answerType !== 'proof' || !rubric) error(404, 'Not found');
	return { attempt, item, rubric };
}

/** The page of one proof task, or of one attempt at it. */
export async function loadProofPage(
	deps: ProofDeps,
	user: User,
	courseId: string,
	itemId: string,
	attemptId: string | null
): Promise<ProofPage> {
	const course = await studiedCourse(deps.db, user, courseId);
	const language = languageOf(course);
	const { item, rubric } = await rubricedItem(deps.db, course.id, itemId);
	let state: ProofState | null = null;
	if (attemptId !== null) {
		const owned = await ownedAttempt(deps.db, user!, course, attemptId);
		if (owned.attempt.itemId !== item.id) error(404, 'Not found');
		state = await stateOf(
			deps,
			user!,
			owned.attempt,
			rubric,
			item.key.referenceSolutionMd,
			language
		);
	}
	return {
		course: { id: course.id, title: course.title, locale: course.locale },
		task: { id: item.id, promptHtml: renderMarkdown(item.promptMd, language) },
		state
	};
}

const answerSchema = z.strictObject({
	text: z.string().max(20_000),
	confidence: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
	durationMs: z.number().int().min(0).max(86_400_000).optional()
});

/** Stores the proof and queues its two assessments; the page then asks the person to assess themself. */
export async function submitProofAnswer(
	deps: ProofDeps,
	user: User,
	courseId: string,
	itemId: string,
	rawBody: unknown
): Promise<ProofState> {
	const course = await studiedCourse(deps.db, user, courseId);
	const { item, rubric } = await rubricedItem(deps.db, course.id, itemId);
	const body = answerSchema.safeParse(rawBody);
	if (!body.success) error(400, 'The answer is not in the form the route reads');
	let submitted;
	try {
		submitted = await submitProof(deps.db, {
			userId: user!.id,
			courseId: course.id,
			itemId: item.id,
			text: body.data.text,
			confidence: body.data.confidence,
			...(body.data.durationMs === undefined ? {} : { durationMs: body.data.durationMs })
		});
	} catch (caught) {
		if (caught instanceof ProofError) {
			error(caught.code === 'too_long' ? 422 : 404, caught.code);
		}
		throw caught;
	}
	if (submitted.needsAssessment) {
		try {
			await deps.enqueueAssessments({
				attemptId: submitted.attemptId,
				userId: user!.id,
				courseId: course.id
			});
		} catch {
			// The attempt stands; the page asks for the assessments again when it is loaded.
		}
	}
	const attempt = (await findAttempt(deps.db, submitted.attemptId))!;
	return stateOf(deps, user!, attempt, rubric, item.key.referenceSolutionMd, languageOf(course));
}

const selfSchema = z.strictObject({ ticked: z.array(z.string().max(40)).max(50) });

/** The criteria the person ticked. Recorded once; the state then waits for, or shows, the assessment. */
export async function submitSelfAssessment(
	deps: ProofDeps,
	user: User,
	courseId: string,
	attemptId: string,
	rawBody: unknown
): Promise<ProofState> {
	const course = await studiedCourse(deps.db, user, courseId);
	const { attempt, item, rubric } = await ownedAttempt(deps.db, user!, course, attemptId);
	const body = selfSchema.safeParse(rawBody);
	if (!body.success) error(400, 'The assessment is not in the form the route reads');
	await recordSelfAssessment(deps.db, attempt.id, body.data.ticked);
	const current = (await findAttempt(deps.db, attempt.id))!;
	return stateOf(deps, user!, current, rubric, item.key.referenceSolutionMd, languageOf(course));
}

/** The state of one attempt, for the page that waits for the assessments. */
export async function loadProofState(
	deps: ProofDeps,
	user: User,
	courseId: string,
	attemptId: string
): Promise<ProofState> {
	const course = await studiedCourse(deps.db, user, courseId);
	const { attempt, item, rubric } = await ownedAttempt(deps.db, user!, course, attemptId);
	return stateOf(deps, user!, attempt, rubric, item.key.referenceSolutionMd, languageOf(course));
}
