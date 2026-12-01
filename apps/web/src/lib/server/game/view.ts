import {
	addDays,
	applyGoalDay,
	badgeKinds,
	dailyQuestIds,
	EMPTY_STREAK,
	gameRules,
	liveStreak,
	localDay,
	reachableQuests,
	selectDailyQuests,
	weekStart,
	walkLapses,
	type BadgeKind,
	type DailyQuestId,
	type DayFacts,
	type GameRules,
	type PolicyParams,
	type StreakState
} from '@teach/core';
import {
	gamePolicyVersion,
	getGameState,
	getLatestPolicy,
	getPolicy,
	listBadges,
	listDueDays,
	listGoalDays,
	listQuestKeys,
	listSkillLast,
	loadDayProgress,
	type Executor
} from '@teach/db';

/*
 * What the screens of the game layer show, read from the stored rows and the log. This module
 * only reads: it never changes a status, a schedule or a verdict.
 */

export type StripState = 'goal' | 'rest' | 'freeze' | 'missed' | 'today' | 'empty';

export interface QuestView {
	id: DailyQuestId;
	xp: number;
	done: boolean;
}

export interface BadgeView {
	kind: BadgeKind;
	/** The highest tier earned; 0 when none. */
	tier: number;
	tierCount: number;
	/** The number the next tier asks for, or the last one when all are earned. */
	value: number | null;
	/** The day the highest tier was earned. */
	awardedOn: string | null;
}

export interface GameView {
	xp: { week: number; total: number };
	streak: { days: number; best: number; freezes: number; litToday: boolean };
	goal: { progress: number; done: boolean; rest: boolean };
	strip: { day: string; state: StripState }[];
	quests: QuestView[];
	weekly: { done: boolean; days: number; target: number; xp: number };
	badges: BadgeView[];
	rules: {
		calibrationWindow: number;
		calibrationPercent: number;
		longWayBackDays: number;
		freshEyes: number;
	};
}

export interface GameViewInput {
	userId: string;
	timeZone: string;
	now: Date;
	/** What the forecast says about today: whether checks are due and whether a skill can start. */
	dueToday: boolean;
	introducibleToday: boolean;
}

/** The game rules of one policy version; a version that is not stored is an error, not a fallback. */
export async function rulesOfPolicy(db: Executor, version: number): Promise<GameRules> {
	const policy = await getPolicy(db, version);
	if (!policy) throw new Error(`policy version ${version} is not stored`);
	return gameRules(policy.params as unknown as PolicyParams);
}

/**
 * The game rules of a person. The game runs across courses, so it reads the policy its own state
 * stands under (`gamePolicyVersion`: the version the last rebuild derived XP, streak and badges
 * with, else the newest among the person's courses). Only a person with neither a game nor a
 * course reads the newest policy; nothing of theirs is counted under it.
 */
export async function personRules(db: Executor, userId: string): Promise<GameRules> {
	const version = await gamePolicyVersion(db, userId);
	if (version !== null) return rulesOfPolicy(db, version);
	const latest = await getLatestPolicy(db);
	if (!latest) throw new Error('no policy is stored');
	return gameRules(latest.params as unknown as PolicyParams);
}

const STRIP_DAYS = 7;

function badgeViews(
	rows: Awaited<ReturnType<typeof listBadges>>,
	rules: GameRules,
	timeZone: string
): BadgeView[] {
	const tiers: Partial<Record<BadgeKind, readonly number[]>> = {
		steady: rules.steady_tiers,
		mastered: rules.mastered_tiers
	};
	return badgeKinds.map((kind) => {
		const own = rows.filter((row) => row.badge === kind);
		const best = own.reduce<(typeof own)[number] | undefined>(
			(top, row) => (top === undefined || row.tier > top.tier ? row : top),
			undefined
		);
		const list = tiers[kind];
		const tier = best?.tier ?? 0;
		const tierCount = list?.length ?? 1;
		const value = list ? (list[Math.min(tier, list.length - 1)] ?? null) : null;
		return {
			kind,
			tier,
			tierCount,
			value,
			awardedOn: best ? localDay(best.awardedAt, timeZone) : null
		};
	});
}

/**
 * The game layer of one person as of `now`. `facts` of the past come from the review log; today's
 * come from the forecast the caller passes in.
 */
export async function loadGameView(
	db: Executor,
	input: GameViewInput,
	parts: { strip?: boolean; badges?: boolean } = {}
): Promise<GameView> {
	const { userId, timeZone, now } = input;
	const today = localDay(now, timeZone);
	const rules = await personRules(db, userId);
	const state = await getGameState(db, userId);
	const week = weekStart(today);

	const goalDays = await listGoalDays(db, userId, timeZone, '2000-01-01');
	const goalSet = new Set(goalDays);
	const firstActive = goalDays[0] ?? today;
	const dueDays = new Set(await listDueDays(db, userId, timeZone, firstActive, today));
	const due: DayFacts['due'] = dueDays;

	// The stored streak, with the lapses since the last goal day read and not stored.
	const stored: StreakState = state
		? {
				streak: state.streakDays,
				best: state.streakBest,
				freezes: state.freezesHeld,
				lastGoalDay: state.lastGoalDay
			}
		: EMPTY_STREAK;
	const live = liveStreak(stored, today, due);

	// The days a freeze covered, found by walking the goal days the way the streak is counted.
	const spent = new Set<string>();
	let walked = EMPTY_STREAK;
	for (const day of goalDays) {
		const step = applyGoalDay(walked, day, due, rules);
		step.spent.forEach((d) => spent.add(d));
		walked = step.state;
	}
	walkLapses(walked, addDays(today, -1), due).spent.forEach((d) => spent.add(d));

	const progress = await loadDayProgress(db, userId, timeZone, today);
	const goalToday = goalSet.has(today) || progress?.finished === true;
	const rest = !input.dueToday && !goalToday;
	const ring =
		goalToday || progress === null || progress.planned === 0
			? goalToday
				? 1
				: 0
			: Math.min(1, progress.answered / progress.planned);

	const strip: GameView['strip'] = [];
	if (parts.strip) {
		for (let offset = STRIP_DAYS - 1; offset >= 0; offset--) {
			const day = addDays(today, -offset);
			let stateOfDay: StripState;
			if (goalSet.has(day)) stateOfDay = 'goal';
			else if (day === today) stateOfDay = rest ? 'rest' : 'today';
			else if (day < firstActive) stateOfDay = 'empty';
			else if (spent.has(day)) stateOfDay = 'freeze';
			else if (!dueDays.has(day)) stateOfDay = 'rest';
			else stateOfDay = 'missed';
			strip.push({ day, state: stateOfDay });
		}
	}

	// The quests of the day: those already completed stay, the rest is chosen by the seed.
	const skillLast = await listSkillLast(db, userId, timeZone, today);
	const keys = await listQuestKeys(db, userId, today, week);
	const reachable = reachableQuests(
		today,
		skillLast,
		{
			due: input.dueToday ? new Set([today]) : new Set<string>(),
			introducible: input.introducibleToday ? new Set([today]) : new Set<string>()
		},
		rules
	);
	const doneIds = dailyQuestIds.filter((id) => keys.includes(`quest:${today}:${id}`));
	const chosen = selectDailyQuests(userId, today, reachable, rules);
	const ids = [...doneIds, ...chosen.filter((id) => !doneIds.includes(id))].slice(
		0,
		Math.max(rules.quests_per_day, doneIds.length)
	);
	const quests = dailyQuestIds
		.filter((id) => ids.includes(id))
		.map((id) => ({ id, xp: rules.quest_xp, done: doneIds.includes(id) }));

	const weekDays = goalDays.filter((day) => weekStart(day) === week).length;
	const badges = parts.badges ? badgeViews(await listBadges(db, userId), rules, timeZone) : [];

	return {
		xp: {
			week: state && state.weekStart === week ? state.xpWeek : 0,
			total: state?.xpTotal ?? 0
		},
		streak: {
			days: live.streak,
			best: Math.max(stored.best, live.streak),
			freezes: live.freezes,
			litToday: goalToday
		},
		goal: { progress: ring, done: goalToday, rest },
		strip,
		quests,
		weekly: {
			done: keys.includes(`quest:weekly:${week}`),
			days: weekDays,
			target: rules.weekly_goal_days,
			xp: rules.weekly_quest_xp
		},
		badges,
		rules: {
			calibrationWindow: rules.calibration_window,
			calibrationPercent: Math.round(rules.calibration_tolerance * 100),
			longWayBackDays: rules.long_way_back_days,
			freshEyes: rules.fresh_eyes_checks
		}
	};
}
