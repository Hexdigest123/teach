import { error } from '@sveltejs/kit';
import {
	findServerItem,
	findSessionItemAttempt,
	listSkills,
	listVerdicts,
	markTutored
} from '@teach/db';
import { MAX_TUTOR_TEXT, MAX_TUTOR_TURNS, tutorMessages, tutorPractice } from '@teach/prompts';
import { z } from 'zod';
import { MAX_HINT_RUNG } from '@teach/core';
import { contentLanguage, ownedSession, studiedCourse } from '../study/access.ts';
import { hintRungIn, parsePlan } from '../study/plan.ts';
import type { StudyDeps } from '../study/service.ts';
import { renderMarkdown } from '../markdown.ts';
import { firstWrongStepOf, tutorContext } from './context.ts';
import { guardStream, holdBackFor, leaks } from './guard.ts';

const text = z.string().min(1).max(MAX_TUTOR_TEXT);

const bodySchema = z
	.strictObject({
		sessionId: z.uuid(),
		itemId: z.uuid(),
		/** `hint` writes the hint of the rung reached; `chat` answers a message. */
		kind: z.enum(['hint', 'chat']),
		message: text.optional(),
		history: z
			.array(z.strictObject({ role: z.enum(['learner', 'tutor']), text }))
			.max(MAX_TUTOR_TURNS)
			.optional()
	})
	// A chat is a message, and a hint is not.
	.refine((body) => (body.kind === 'chat') === (body.message !== undefined));

/** One line of the answer. The stream is lines of JSON, one event each. */
export type TutorEvent =
	| { t: 'text'; d: string }
	/** The whole message once more, rendered: formulas set, lists made. */
	| { t: 'html'; d: string }
	| { t: 'end' }
	/** The text was cut before it stated the answer the ladder has not given. */
	| { t: 'stopped' }
	| { t: 'error'; reason: string };

const line = (event: TutorEvent): Uint8Array =>
	new TextEncoder().encode(`${JSON.stringify(event)}\n`);

const failureStatus = (reason: string): number =>
	reason === 'budget_reached' ? 429 : reason === 'provider_error' ? 502 : 503;

/**
 * The tutor of practice mode. What it may say is decided here, on the server:
 *
 * 1. The session must be a practice session of this person in this course, open, with the task
 *    in its plan. Any other mode is refused with 403 before the model is asked anything: in
 *    check mode there is no tutor, whatever the request says.
 * 2. The rung of the hint ladder is the one the server counted for the task, never one the
 *    browser names. After the verdict the solution is in front of the learner and the rung is
 *    the top one.
 * 3. The prompt holds the task and of the key only what the rung allows (`tutorContext`).
 * 4. Text that states the final answer below the top rung is cut before it is sent (`guardStream`).
 * 5. The model is the tutor slot of the gateway: its budget, its log, its provider.
 */
export async function streamTutor(
	deps: StudyDeps,
	user: { id: string; locale?: string } | null,
	courseId: string,
	rawBody: unknown,
	signal?: AbortSignal
): Promise<Response> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const parsed = bodySchema.safeParse(rawBody);
	if (!parsed.success) error(422, 'The request does not fit');
	const body = parsed.data;
	const session = await ownedSession(db, user!, course, body.sessionId);
	if (session.mode !== 'practice') error(403, 'There is no tutor in this mode');
	if (session.endedAt !== null) error(409, 'The session is over');
	const plan = parsePlan(session.plan);
	if (!plan.itemIds.includes(body.itemId)) error(404, 'Not found');
	const item = await findServerItem(db, body.itemId);
	if (!item || item.courseId !== course.id) error(404, 'Not found');

	// With a verdict the solution is shown anyway; before it, the rung the server has counted.
	const attempt = await findSessionItemAttempt(db, session.id, item.id);
	const answered = attempt !== undefined;
	// After a wrong answer the tutor works from the step the verifier found wrong (T7).
	const wrongStep =
		attempt && attempt.outcome !== 'pending'
			? firstWrongStepOf(attempt, await listVerdicts(db, attempt.id))
			: null;
	const rung = answered ? MAX_HINT_RUNG : hintRungIn(plan, item.id);
	if (body.kind === 'hint') {
		if (rung === 0) error(409, 'Take a rung of the ladder first');
		// The top rung is the reference solution itself, shown as it was written.
		if (rung >= MAX_HINT_RUNG) error(409, 'The solution is shown as written');
	}
	if (!deps.gateway) error(503, 'The tutor is not available');

	const context = tutorContext(item, rung);
	const skill = (await listSkills(db, course.id)).find((entry) => entry.id === item.skillIds[0]);
	const language = contentLanguage(course);
	const result = await deps.gateway().streamText({
		role: 'tutor',
		prompt: tutorPractice,
		messages: tutorMessages({
			locale: user!.locale === 'en' ? 'en' : 'de',
			rung: context.rung,
			taskMd: context.taskMd,
			skillName: skill?.name ?? null,
			authoredHints: context.authoredHints,
			firstStepMd: context.firstStepMd,
			solutionMd: context.solutionMd,
			wrongStep,
			request: body.kind,
			history: body.history ?? [],
			message: body.message ?? null
		}),
		context: {
			userId: user!.id,
			courseId: course.id,
			entityKind: 'item',
			entityId: item.id
		},
		signal
	});
	if (!result.ok) {
		return Response.json(
			{ reason: result.failure.reason },
			{ status: failureStatus(result.failure.reason), headers: { 'cache-control': 'no-store' } }
		);
	}
	// A conversation before the verdict is help the ladder does not count: the attempt says so (T5).
	if (body.kind === 'chat' && !answered) await markTutored(db, session.id, item.id);

	const guarded = guardStream(
		result.text,
		(written) => leaks(written, context.secrets, context.taskMd, context.resultSecrets),
		holdBackFor(context.secrets)
	);
	let whole = '';
	const body$ = new ReadableStream<Uint8Array>({
		async start(controller) {
			try {
				for await (const delta of guarded.text) {
					whole += delta;
					controller.enqueue(line({ t: 'text', d: delta }));
				}
				if (guarded.state.stopped) {
					controller.enqueue(line({ t: 'stopped' }));
				} else {
					controller.enqueue(line({ t: 'html', d: renderMarkdown(whole, language) }));
					controller.enqueue(line({ t: 'end' }));
				}
			} catch {
				controller.enqueue(line({ t: 'error', reason: 'provider_error' }));
			} finally {
				controller.close();
			}
		},
		async cancel() {
			await guarded.text.return(undefined);
		}
	});
	return new Response(body$, {
		headers: {
			'content-type': 'application/x-ndjson; charset=utf-8',
			'cache-control': 'no-store',
			'x-content-type-options': 'nosniff'
		}
	});
}
