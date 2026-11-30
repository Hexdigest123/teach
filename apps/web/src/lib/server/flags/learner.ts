import { error } from '@sveltejs/kit';
import { flagKinds, FLAG_NOTE_MAX_LENGTH, type FlagKind } from '@teach/core';
import { createFlag, FlagError, findAttempt, type Db } from '@teach/db';
import { z } from 'zod';
import { requireUser, type GuardEvent } from '../auth/guard.ts';
import { studiedCourse } from '../study/access.ts';

const body = z.object({
	attemptId: z.uuid(),
	kind: z.enum(flagKinds),
	note: z.string().max(FLAG_NOTE_MAX_LENGTH).optional()
});

export interface FlagResult {
	/** False when the person had flagged the same thing already. */
	created: boolean;
	kind: FlagKind;
}

/**
 * A learner flags the item of one of their own answers, or appeals its verdict. The attempt
 * names the item, so that nobody can flag an item they have not met, and it has to be the
 * person's own attempt in a course they belong to: anything else is the answer of a course
 * that does not exist. A plain flag keeps no attempt; an appeal keeps it.
 */
export async function submitFlag(
	db: Db,
	event: GuardEvent,
	courseId: string,
	raw: unknown
): Promise<FlagResult> {
	const user = requireUser(event);
	const course = await studiedCourse(db, user, courseId);
	const parsed = body.safeParse(raw);
	if (!parsed.success) error(400, 'The flag is not valid');
	const input = parsed.data;
	const attempt = await findAttempt(db, input.attemptId);
	if (attempt === undefined || attempt.userId !== user.id || attempt.courseId !== course.id)
		error(404, 'Not found');
	try {
		const created = await createFlag(db, {
			courseId: course.id,
			itemId: attempt.itemId,
			userId: user.id,
			kind: input.kind,
			...(input.note === undefined ? {} : { note: input.note }),
			...(input.kind === 'verdict_appeal' ? { attemptId: attempt.id } : {})
		});
		return { created: created.created, kind: input.kind };
	} catch (cause) {
		if (cause instanceof FlagError) {
			if (cause.code === 'too_many') error(429, 'Too many flags today');
			if (cause.code === 'attempt_pending') error(409, 'The answer has no verdict yet');
			error(400, 'The flag is not valid');
		}
		throw cause;
	}
}
