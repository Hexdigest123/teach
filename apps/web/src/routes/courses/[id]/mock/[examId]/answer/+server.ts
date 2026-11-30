import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { readJson } from '#lib/server/json.ts';
import { getMockDeps } from '#lib/server/mock/deps.ts';
import { saveAnswer } from '#lib/server/mock/service.ts';
import type { RequestHandler } from './$types';

/** Saves the answer to one task of the open sitting; replaces the one before. Refused after the end. */
export const PUT: RequestHandler = async (event) => {
	const user = requireUser(event);
	const saved = await saveAnswer(
		getMockDeps(),
		user,
		event.params.id,
		event.params.examId,
		await readJson(event.request)
	);
	return json(saved, { headers: { 'cache-control': 'no-store' } });
};
