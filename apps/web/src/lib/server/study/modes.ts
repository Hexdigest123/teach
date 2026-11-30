import type { AttemptMode } from '@teach/core';
import type { Course, StudySession } from '@teach/db';
import type { StudyPage } from '#lib/study/types.ts';
import type { ContentLanguage } from '../markdown.ts';
import type { StudyDeps } from './service.ts';

/**
 * The dispatch of the study page by mode. A session has one mode, and that mode decides what
 * the page loads and which screen shows it: check and practice are the task player; the other
 * modes register their loader here, and the screen for it in
 * `lib/components/session/mode-views.ts`.
 */
export interface ModeContext {
	deps: StudyDeps;
	user: { id: string; locale?: string };
	course: Course;
	session: StudySession;
	language: ContentLanguage;
}

export type ModeLoader = (context: ModeContext) => Promise<StudyPage>;

const loaders = new Map<AttemptMode, ModeLoader>();

/** Registers the loader of a mode; a later call for the same mode replaces the earlier one. */
export function registerModeLoader(mode: AttemptMode, loader: ModeLoader): void {
	loaders.set(mode, loader);
}

export const modeLoader = (mode: AttemptMode): ModeLoader | undefined => loaders.get(mode);
