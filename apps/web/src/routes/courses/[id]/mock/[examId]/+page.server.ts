import { fail, isHttpError, redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { getMockDeps } from '#lib/server/mock/deps.ts';
import { loadMockExam, selfAssess, startSitting, submitSitting } from '#lib/server/mock/service.ts';
import type { Actions, PageServerLoad } from './$types';

const text = (value: FormDataEntryValue | null): string => (typeof value === 'string' ? value : '');

export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	return loadMockExam(getMockDeps(), user, event.params.id, event.params.examId);
};

export const actions: Actions = {
	/** Starts the one sitting; the page then shows the tasks. */
	start: async (event) => {
		const user = requireUser(event);
		try {
			await startSitting(getMockDeps(), user, event.params.id, event.params.examId);
		} catch (caught) {
			if (isHttpError(caught) && caught.status === 409) {
				return fail(409, { form: 'start' as const, problem: 'failed' as const });
			}
			throw caught;
		}
		return { form: 'start' as const, started: true as const };
	},
	/** Ends the sitting now. */
	submit: async (event) => {
		const user = requireUser(event);
		await submitSitting(getMockDeps(), user, event.params.id, event.params.examId);
		redirect(303, `/courses/${event.params.id}/mock/${event.params.examId}`);
	},
	/** The points a person gives themselves for a part that no checker decided. */
	self: async (event) => {
		const user = requireUser(event);
		const form = await event.request.formData();
		try {
			await selfAssess(getMockDeps(), user, event.params.id, event.params.examId, {
				partId: text(form.get('part')),
				points: Number(form.get('points'))
			});
		} catch (caught) {
			if (isHttpError(caught) && (caught.status === 400 || caught.status === 409)) {
				return fail(caught.status, {
					form: 'self' as const,
					part: text(form.get('part')),
					problem: 'failed' as const
				});
			}
			throw caught;
		}
		return { form: 'self' as const, saved: true as const };
	}
};
