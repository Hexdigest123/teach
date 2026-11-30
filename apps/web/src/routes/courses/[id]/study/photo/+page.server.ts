import { redirect } from '@sveltejs/kit';
import { handwritingKindOf } from '@teach/handwriting';
import { requireUser } from '#lib/server/auth/guard.ts';
import { getHandwritingDeps } from '#lib/server/handwriting/deps.ts';
import { loadLatestCapture } from '#lib/server/handwriting/service.ts';
import { loadStudyPage } from '#lib/server/study/service.ts';
import type { PageServerLoad } from './$types';

/** The photo of the task in front of the person: the task, and the capture they started, if any. */
export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	const courseId = event.params.id;
	const sessionId = event.url.searchParams.get('session');
	const back = `/courses/${courseId}/study${sessionId ? `?session=${encodeURIComponent(sessionId)}` : ''}`;
	if (sessionId === null) redirect(303, back);

	const deps = getHandwritingDeps();
	const page = await loadStudyPage(deps.study, user, courseId, sessionId);
	if (page.state !== 'session' || page.current === null || page.current.attempt !== null) {
		redirect(303, back);
	}
	const { current } = page;
	if (handwritingKindOf(current.item.layout) === null) redirect(303, back);

	return {
		course: page.course,
		sessionId: page.sessionId,
		total: page.total,
		task: current,
		capture: await loadLatestCapture(deps, user, page.sessionId, current.item.id)
	};
};
