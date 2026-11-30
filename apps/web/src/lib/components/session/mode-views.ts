import type { Component } from 'svelte';
import type { StudyPage } from '#lib/study/types.ts';
import IntroduceStep from './IntroduceStep.svelte';

/** What the study page hands to the screen of a mode that is not the task player. */
export type ModeData = Extract<StudyPage, { state: 'mode' }>;

/**
 * The screens of the modes that have one of their own. The study page dispatches on the mode of
 * the open session: check and practice are the task player (`Player.svelte`); every other mode
 * is looked up here. A screen takes the page data as `data` and ends its part of the day with
 * the form action `?/continue` (field `sessionId`), which opens the next session or the summary.
 *
 * To plug in a screen, import it and set it under its mode. The server side of a mode is
 * `registerModeLoader` in `lib/server/study/modes.ts`.
 */
export const modeViews: Partial<Record<ModeData['mode'], Component<{ data: ModeData }>>> = {
	introduce: IntroduceStep
};
