import { localDay } from '@teach/core';
import { forecastCourse } from '@teach/db';
import { requireUser } from '../auth/guard.ts';
import { loadCourseList } from '../courses/courses.ts';
import { loadSetting, type GameDeps, type GameEvent } from './setting.ts';
import { loadGameView, type GameView } from './view.ts';

/** What waits in one course, in the words of the card. */
export interface CourseToday {
	courseId: string;
	dueCount: number;
	dueMinutes: number;
	newSkills: number;
	/** Whole days until the next check, when none is due now. */
	nextInDays: number | null;
}

export interface Today {
	setting: { mode: 'full' | 'calm' | 'off' };
	courses: Awaited<ReturnType<typeof loadCourseList>>['courses'];
	forecasts: CourseToday[];
	/** The id of the course with the most due work, which carries the primary button. */
	primaryCourseId: string | null;
	totals: { dueCount: number; dueMinutes: number; newSkills: number; nextInDays: number | null };
	/** Counters and quests. Null with the setting at off: nothing of the game layer is read. */
	game: GameView | null;
}

/** The forecast of every course of a person, and the totals the greeting says. */
export async function loadForecasts(
	deps: GameDeps,
	userId: string,
	timeZone: string,
	courseIds: string[],
	now: Date
) {
	const today = localDay(now, timeZone);
	const forecasts = await Promise.all(
		courseIds.map(async (courseId): Promise<CourseToday> => {
			const forecast = await forecastCourse(deps.db, userId, courseId, now);
			const next = forecast.nextDueAt;
			let nextInDays: number | null = null;
			if (next !== null) {
				const target = Date.parse(`${localDay(next, timeZone)}T00:00:00Z`);
				nextInDays = Math.max(
					1,
					Math.round((target - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
				);
			}
			return {
				courseId,
				dueCount: forecast.dueCount,
				dueMinutes: Math.round(forecast.dueMinutes),
				newSkills: forecast.newSkills,
				nextInDays
			};
		})
	);
	const nexts = forecasts.map((f) => f.nextInDays).filter((n): n is number => n !== null);
	const totals = {
		dueCount: forecasts.reduce((sum, f) => sum + f.dueCount, 0),
		dueMinutes: forecasts.reduce((sum, f) => sum + f.dueMinutes, 0),
		newSkills: forecasts.reduce((sum, f) => sum + f.newSkills, 0),
		nextInDays: nexts.length > 0 ? Math.min(...nexts) : null
	};
	const primary = [...forecasts].sort((a, b) => b.dueMinutes - a.dueMinutes)[0];
	return {
		forecasts,
		totals,
		primaryCourseId: primary && primary.dueMinutes > 0 ? primary.courseId : null
	};
}

/**
 * The Today screen of the signed-in person: their courses with what waits in each, the forecast
 * for the greeting, and, unless the game elements are off, the counters and the quests.
 */
export async function loadToday(deps: GameDeps, event: GameEvent): Promise<Today> {
	const user = requireUser(event);
	const now = (deps.now ?? (() => new Date()))();
	const [{ courses }, setting] = await Promise.all([
		loadCourseList(deps, event),
		loadSetting(deps, event)
	]);
	const { forecasts, totals, primaryCourseId } = await loadForecasts(
		deps,
		user.id,
		user.timeZone,
		courses.map((course) => course.id),
		now
	);
	const game =
		setting.mode === 'off'
			? null
			: await loadGameView(deps.db, {
					userId: user.id,
					timeZone: user.timeZone,
					now,
					dueToday: totals.dueCount > 0,
					introducibleToday: totals.newSkills > 0
				});
	return { setting: { mode: setting.mode }, courses, forecasts, primaryCourseId, totals, game };
}
