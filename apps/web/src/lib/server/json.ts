import { error } from '@sveltejs/kit';

/**
 * The body of a request that must be JSON. Anything else is refused: a form
 * that another site posts cannot have this content type, so asking for it keeps
 * such a form out of an endpoint that is not meant for forms.
 */
export async function readJson(request: Request): Promise<unknown> {
	const type = request.headers.get('content-type') ?? '';
	if (!type.toLowerCase().startsWith('application/json')) error(415, 'Send the request as JSON');
	try {
		return await request.json();
	} catch {
		error(400, 'The request is not valid JSON');
	}
}
