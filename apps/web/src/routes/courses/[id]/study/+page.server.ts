import { fail, redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import {
	startExamSession,
	startIntroduction,
	startTodaySession
} from '#lib/server/study/compose.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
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
		event.url.searchParams.get('session'),
		{ skill: event.url.searchParams.get('skill'), mode: event.url.searchParams.get('mode') }
	);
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
	 * Starts a session and opens it. `kind` says which: today's composed session, practice of one
	 * skill, exam mode, or a check over every task of the course.
	 */
	start: async (event) => {
		const user = requireUser(event);
		const deps = getStudyDeps();
		const form = await event.request.formData();
		const kind = form.get('kind');
		const courseId = event.params.id;
		if (kind === 'practice') {
			const skillId = form.get('skillId');
			const difficulty = form.get('difficulty') ?? 'auto';
			if (typeof skillId !== 'string' || skillId === '' || !isDifficultyChoice(difficulty)) {
				return fail(422, { startError: 'skill' as const });
			}
			const session = await startPracticeSession(deps, user, courseId, { skillId, difficulty });
			redirect(303, opened(courseId, session.id));
		}
		if (kind === 'introduce') {
			const skillId = form.get('skillId');
			if (typeof skillId !== 'string' || skillId === '')
				return fail(422, { startError: 'skill' as const });
			const session = await startIntroduction(deps, user, courseId, skillId);
			redirect(303, opened(courseId, session.id));
		}
		const session =
			kind === 'exam'
				? await startExamSession(deps, user, courseId)
				: kind === 'check'
					? await startCheckSession(deps, user, courseId)
					: await startTodaySession(deps, user, courseId);
		redirect(303, opened(courseId, session.id));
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
