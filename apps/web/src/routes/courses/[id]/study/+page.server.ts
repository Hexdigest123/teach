import { fail, redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { startExamSession, startReviewDueSession } from '#lib/server/study/compose.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
import {
	mayPractiseSkill,
	mayStudyFreely,
	startNode,
	startTestOut
} from '#lib/server/study/lesson.ts';
import { startPracticeSession } from '#lib/server/study/practice.ts';
import { summaryPath } from '#lib/server/study/advance.ts';
import { completeSession, loadStudyPage, startCheckSession } from '#lib/server/study/service.ts';
import { isDifficultyChoice } from '#lib/study/difficulty.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	const page = await loadStudyPage(
		getStudyDeps(),
		user,
		event.params.id,
		event.url.searchParams.get('session')
	);
	// Nothing starts here: the lesson path (the course home) and the practice hub start sessions.
	// Only a start that was refused stays, to say why.
	if (page.state === 'start' && event.request.method !== 'POST') {
		redirect(303, `/courses/${event.params.id}`);
	}
	// A session whose tasks are done hands over: to the next session of the day, or to the summary.
	if (page.state === 'session' && page.finished) {
		redirect(
			303,
			page.next === null
				? summaryPath(event.params.id, page.sessionId)
				: `/courses/${event.params.id}/study?session=${page.next}`
		);
	}
	return page;
};

const opened = (courseId: string, sessionId: string) =>
	`/courses/${courseId}/study?session=${sessionId}`;

export const actions: Actions = {
	/**
	 * Starts a session and opens it. `kind` says which: from the lesson path a node (`node`, its
	 * key; an intro node opens the introduction of its skill on its own screen) or a test-out of a
	 * unit (`unit`, its id); from the practice hub the due checks, or practice of one skill whose
	 * check on the path is passed; exam mode. A check over every task
	 * of the course is for the people who build it. Introductions start only from the path (422),
	 * and today's composed session is gone: the path is the way through the course. A chest starts
	 * nothing: it opens and the path shows it opened.
	 */
	start: async (event) => {
		const user = requireUser(event);
		const deps = getStudyDeps();
		const form = await event.request.formData();
		const kind = form.get('kind');
		const courseId = event.params.id;
		if (kind === 'node') {
			const key = form.get('node');
			if (typeof key !== 'string' || key === '') return fail(422, { startError: 'node' as const });
			const started = await startNode(deps, user, courseId, key);
			if (started.kind === 'refused') {
				return fail(started.refusal.status, { startError: started.refusal.reason });
			}
			if (started.kind === 'chest') {
				redirect(303, `/courses/${courseId}?opened=${encodeURIComponent(started.nodeKey)}`);
			}
			// An introduction has a screen of its own; it ends on the summary, as a lesson does.
			if (started.kind === 'introduction') {
				redirect(303, `/courses/${courseId}/introduce?session=${started.session.id}`);
			}
			redirect(303, opened(courseId, started.session.id));
		}
		if (kind === 'test-out') {
			const unitId = form.get('unit');
			if (typeof unitId !== 'string' || unitId === '') {
				return fail(422, { startError: 'unit' as const });
			}
			const started = await startTestOut(deps, user, courseId, unitId);
			if (started.kind === 'refused') {
				return fail(started.refusal.status, { startError: started.refusal.reason });
			}
			redirect(303, opened(courseId, started.session.id));
		}
		if (kind === 'review-due') {
			const session = await startReviewDueSession(deps, user, courseId);
			// Nothing is due any more: back to the hub, which says so.
			if (session === null) redirect(303, `/courses/${courseId}/practice?notice=nothing-due`);
			redirect(303, opened(courseId, session.id));
		}
		if (kind === 'practice') {
			const skillId = form.get('skillId');
			const difficulty = form.get('difficulty') ?? 'auto';
			if (typeof skillId !== 'string' || skillId === '' || !isDifficultyChoice(difficulty)) {
				return fail(422, { startError: 'skill' as const });
			}
			if (!(await mayPractiseSkill(deps.db, user, courseId, skillId))) {
				return fail(403, { startError: 'practice' as const });
			}
			const session = await startPracticeSession(deps, user, courseId, { skillId, difficulty });
			redirect(303, opened(courseId, session.id));
		}
		if (kind === 'introduce') return fail(422, { startError: 'introduce' as const });
		if (kind === 'exam') {
			const session = await startExamSession(deps, user, courseId);
			redirect(303, opened(courseId, session.id));
		}
		if (kind === 'check') {
			if (!(await mayStudyFreely(deps.db, user, courseId))) {
				return fail(403, { startError: 'check' as const });
			}
			const session = await startCheckSession(deps, user, courseId);
			redirect(303, opened(courseId, session.id));
		}
		// Today's session, or anything else: the path says what comes next.
		redirect(303, `/courses/${courseId}`);
	},

	/** An introduction (or another mode with a screen of its own) is done: on to the next session. */
	continue: async (event) => {
		const user = requireUser(event);
		const form = await event.request.formData();
		const sessionId = form.get('sessionId');
		if (typeof sessionId !== 'string') return fail(422, { startError: 'session' as const });
		const done = await completeSession(getStudyDeps(), user, event.params.id, sessionId);
		redirect(
			303,
			done.next === null
				? summaryPath(event.params.id, done.sessionId)
				: opened(event.params.id, done.next)
		);
	}
};
