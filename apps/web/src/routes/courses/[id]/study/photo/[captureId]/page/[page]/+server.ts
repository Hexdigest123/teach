import { requireUser } from '#lib/server/auth/guard.ts';
import { getHandwritingDeps } from '#lib/server/handwriting/deps.ts';
import { readCapturePage } from '#lib/server/handwriting/service.ts';
import type { RequestHandler } from './$types';

/** One photographed page, for the person who took it and nobody else. */
export const GET: RequestHandler = async (event) => {
	const user = requireUser(event);
	const { bytes, mediaType } = await readCapturePage(
		getHandwritingDeps(),
		user,
		event.params.id,
		event.params.captureId,
		event.params.page
	);
	return new Response(bytes as Uint8Array<ArrayBuffer>, {
		headers: {
			'content-type': mediaType,
			'content-length': String(bytes.length),
			'cache-control': 'private, no-store',
			'x-content-type-options': 'nosniff',
			'content-disposition': 'inline'
		}
	});
};
