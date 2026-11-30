import { requireUser } from '../auth/guard.ts';
import { loadCourseList } from '../courses/courses.ts';
import { loadSetting, type GameDeps, type GameEvent } from './setting.ts';
import { loadForecasts } from './today.ts';
import { loadGameView, type GameView } from './view.ts';

export interface ProfileScreen {
	person: { name: string; email: string };
	setting: { mode: 'full' | 'calm' | 'off' };
	/** Streak, XP, badges and quests. Null with the setting at off: none of it is read. */
	game: GameView | null;
}

/** The profile of the signed-in person: visible to them only, and there is no way to ask for another's. */
export async function loadProfileScreen(deps: GameDeps, event: GameEvent): Promise<ProfileScreen> {
	const user = requireUser(event);
	const now = (deps.now ?? (() => new Date()))();
	const setting = await loadSetting(deps, event);
	const person = { name: user.name, email: user.email };
	if (setting.mode === 'off') return { person, setting: { mode: 'off' }, game: null };
	const { courses } = await loadCourseList(deps, event);
	const { totals } = await loadForecasts(
		deps,
		user.id,
		user.timeZone,
		courses.map((course) => course.id),
		now
	);
	const game = await loadGameView(
		deps.db,
		{
			userId: user.id,
			timeZone: user.timeZone,
			now,
			dueToday: totals.dueCount > 0,
			introducibleToday: totals.newSkills > 0
		},
		{ strip: true, badges: true }
	);
	return { person, setting: { mode: setting.mode }, game };
}
