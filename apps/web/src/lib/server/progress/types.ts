import type { OutcomeSource } from '@teach/core';
import type { TableView } from '#lib/table-query.ts';
import type { Forecast } from './forecast.ts';
import type { SkillView } from './assemble.ts';
import type { UnmetRule } from './unmet.ts';

/** A share of correct checks, or a gap, with the number of checks it rests on. */
export interface Number3 {
	/** Between 0 and 1 (the gap between -1 and 1); null when there is nothing to measure. */
	value: number | null;
	n: number;
}

export interface ThreeNumbers {
	delayed: Number3;
	variants: Number3;
	/** Mean stated confidence minus accuracy; positive means overconfident. */
	calibration: Number3;
}

export interface CourseHead {
	id: string;
	title: string;
	/** The colour this person gave the course. */
	accent: string;
	examDate: string | null;
	daysRemaining: number | null;
}

export interface ProgressData {
	course: CourseHead;
	skillCount: number;
	counts: Record<SkillView['status'], number>;
	fragile: number;
	selfAssessed: number;
	/** Skills with checks that count, for the note on how much the numbers rest on. */
	numbers: ThreeNumbers;
	forecast: Forecast;
	minutesPerDay: number;
}

export interface HistoryRow {
	id: string;
	at: string;
	mode: string;
	outcome: string;
	source: OutcomeSource | null;
	confidence: number | null;
	hintRung: number;
}

export interface SkillPageData {
	course: CourseHead;
	skill: SkillView;
	unmet: UnmetRule[];
	numbers: ThreeNumbers;
	/** The rows of the page the address asks for. */
	history: HistoryRow[];
	historyTable: TableView;
	/** Skills that need this one, and skills this one needs, with their status. */
	needs: { id: string; name: string; status: SkillView['status'] }[];
	unlocks: { id: string; name: string; status: SkillView['status'] }[];
	/** Skills that are easily mixed up with this one. */
	confusable: { id: string; name: string; status: SkillView['status'] }[];
	/** Practice of the skill on its own is open: its check on the path is passed, or the person builds the course. */
	canPractise: boolean;
}
