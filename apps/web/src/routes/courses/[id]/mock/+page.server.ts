import { fail, isHttpError, redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { getMockDeps } from '#lib/server/mock/deps.ts';
import {
	createExam,
	loadMockList,
	parseCreateForm,
	startCalibrationExam
} from '#lib/server/mock/service.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	return loadMockList(getMockDeps(), user, event.params.id);
};

export const actions: Actions = {
	/** Builds an exam from tasks of the course. Owners and editors. */
	create: async (event) => {
		const user = requireUser(event);
		const form = await event.request.formData();
		let id: string;
		try {
			id = (await createExam(getMockDeps(), user, event.params.id, parseCreateForm(form))).id;
		} catch (caught) {
			if (isHttpError(caught) && caught.status === 422) {
				return fail(422, { form: 'create' as const, problem: 'invalid' as const });
			}
			throw caught;
		}
		redirect(303, `/courses/${event.params.id}/mock/${id}`);
	},
	/** A calibration exam: the original exam tasks in a check session, played in the session player. */
	calibrate: async (event) => {
		const user = requireUser(event);
		let sessionId: string;
		try {
			sessionId = await startCalibrationExam(getMockDeps(), user, event.params.id);
		} catch (caught) {
			if (isHttpError(caught) && caught.status === 409) {
				return fail(409, { form: 'calibrate' as const, problem: 'failed' as const });
			}
			throw caught;
		}
		redirect(303, `/courses/${event.params.id}/study?session=${sessionId}`);
	}
};
