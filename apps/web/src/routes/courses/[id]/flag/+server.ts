import { json } from '@sveltejs/kit';
import { getDb } from '#lib/server/connections.ts';
import { submitFlag } from '#lib/server/flags/learner.ts';
import { readJson } from '#lib/server/json.ts';
import type { RequestHandler } from './$types';

/** A learner flags the item of one of their answers, or appeals its verdict. */
export const POST: RequestHandler = async (event) => {
	const result = await submitFlag(getDb(), event, event.params.id, await readJson(event.request));
	return json(result, { headers: { 'cache-control': 'no-store' } });
};
