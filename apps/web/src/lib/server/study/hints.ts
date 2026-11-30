import { error } from '@sveltejs/kit';
import { climbHint, findServerItem, findSessionItemAttempt } from '@teach/db';
import type { ServerItem } from '@teach/core';
import { z } from 'zod';
import { nextRung, rungKind, type HintRung } from '#lib/study/hints.ts';
import type { GivenHint, HintState } from '#lib/study/types.ts';
import { renderMarkdown, type ContentLanguage } from '../markdown.ts';
import { authoredHintsOf } from '../tutor/context.ts';
import { contentLanguage, ownedSession, studiedCourse } from './access.ts';
import { parsePlan } from './plan.ts';
import type { StudyDeps } from './service.ts';

/**
 * The hint ladder of one task as the browser sees it. Of the key, a rung shows only its own
 * part: the author's hint for the rungs 1 to 3 when there is one, the reference solution at 4.
 * Where the author wrote no hint the tutor writes it, on request, from what the rung allows.
 */
export function hintStateOf(item: ServerItem, used: number, language: ContentLanguage): HintState {
	const authored = authoredHintsOf(item.key);
	const given: GivenHint[] = [];
	for (let rung = 1; rung <= Math.min(used, 4); rung += 1) {
		const at = rung as HintRung;
		const text =
			at === 4 ? item.key.referenceSolutionMd : authored.find((hint) => hint.rung === at)?.textMd;
		given.push({
			rung: at,
			kind: rungKind(at),
			html: text ? renderMarkdown(text, language) : null
		});
	}
	return { used, next: nextRung(used), given };
}

const bodySchema = z.strictObject({ sessionId: z.uuid(), itemId: z.uuid() });

/**
 * Takes the next rung of the ladder for a task of a practice session. Check mode has no ladder:
 * the request is refused there, whatever the body says. The rung is kept on the server, in the
 * plan of the session, and goes onto the attempt when the answer is sent; a browser cannot
 * name the rung it has used.
 */
export async function takeHint(
	deps: StudyDeps,
	user: { id: string } | null,
	courseId: string,
	rawBody: unknown
): Promise<{ hints: HintState }> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const parsed = bodySchema.safeParse(rawBody);
	if (!parsed.success) error(422, 'The request does not fit');
	const session = await ownedSession(db, user!, course, parsed.data.sessionId);
	if (session.mode !== 'practice') error(403, 'There are no hints in this mode');
	if (session.endedAt !== null) error(409, 'The session is over');
	if (!parsePlan(session.plan).itemIds.includes(parsed.data.itemId)) error(404, 'Not found');
	if (await findSessionItemAttempt(db, session.id, parsed.data.itemId)) {
		error(409, 'The task is answered');
	}
	const item = await findServerItem(db, parsed.data.itemId);
	if (!item || item.courseId !== course.id || item.status !== 'active') error(404, 'Not found');
	const rung = await climbHint(db, session.id, item.id);
	if (rung === undefined) error(409, 'The session is over');
	return { hints: hintStateOf(item, rung, contentLanguage(course)) };
}
