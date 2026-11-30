import {
	addDays,
	buildBoard,
	canDoInCourse,
	localDay,
	weekStart,
	type PolicyParams
} from '@teach/core';
import {
	getPolicy,
	isOnBoard,
	isSharedCourse,
	joinBoard,
	leaveBoard,
	loadBoardInputs,
	SharingError,
	type Db
} from '@teach/db';
import { fail } from '@sveltejs/kit';
import { requireCourseAction, type CourseEvent } from '../courses/access.ts';

export interface BoardDeps {
	db: Db;
	now?: () => Date;
}

const nowOf = (deps: BoardDeps) => (deps.now ?? (() => new Date()))();

/**
 * The weekly board of a shared course, for a member. A person who has not joined gets no board
 * and nobody's name or XP is read for them; a course with a single member has no board at all.
 * The rows hold a display name, a rank and the XP of the week, and nothing else.
 */
export async function loadBoardPage(deps: BoardDeps, event: CourseEvent, courseId: string) {
	const { user, membership, role } = await requireCourseAction(
		deps.db,
		event,
		courseId,
		'use_board'
	);
	const course = { id: membership.course.id, title: membership.course.title };
	if (!canDoInCourse(role, 'use_board') || !(await isSharedCourse(deps.db, courseId))) {
		return { state: 'alone' as const, course };
	}
	if (!(await isOnBoard(deps.db, courseId, user.id))) {
		return { state: 'not_joined' as const, course };
	}
	const policy = await getPolicy(deps.db, membership.course.policyVersion);
	const cap = (policy?.params as PolicyParams | undefined)?.game.board_daily_cap_xp ?? 300;
	const today = localDay(nowOf(deps), user.timeZone);
	const week = weekStart(today);
	const members = await loadBoardInputs(deps.db, courseId, week, addDays(week, 6));
	const board = buildBoard({ members, viewerId: user.id, today, dailyCap: cap });
	if (board === null) return { state: 'not_joined' as const, course };
	return { state: 'joined' as const, course, board, cap };
}

export async function joinBoardAction(deps: BoardDeps, event: CourseEvent, courseId: string) {
	const { user } = await requireCourseAction(deps.db, event, courseId, 'use_board');
	try {
		await joinBoard(deps.db, courseId, user.id);
	} catch (error) {
		if (error instanceof SharingError) return fail(404, { problem: error.code });
		throw error;
	}
	return { done: 'joined' as const };
}

/** Leaving is one delete: the next read of the board has no row of the person. */
export async function leaveBoardAction(deps: BoardDeps, event: CourseEvent, courseId: string) {
	const { user } = await requireCourseAction(deps.db, event, courseId, 'use_board');
	await leaveBoard(deps.db, courseId, user.id);
	return { done: 'left' as const };
}
