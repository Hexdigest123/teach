import type { BandComparison, MockGrading, PartOutcome, ReadinessBand } from '@teach/core';
import type { SafeHtml } from '#lib/safe-html.ts';
import type { CurrentTask } from '#lib/study/types.ts';

/** The state of the sitting of the person in the list of exams. */
export type SittingLabel = 'none' | 'open' | 'grading' | 'graded';

export interface MockExamEntry {
	id: string;
	title: string;
	durationMinutes: number;
	totalPoints: number;
	partCount: number;
	status: 'draft' | 'ready' | 'retired';
	sitting: SittingLabel;
	/** Percent of the points, once graded. */
	percent: number | null;
}

/** A task the owners and editors may choose for a new exam. */
export interface MockCandidate {
	id: string;
	label: string;
	answerType: string;
}

export interface MockListPage {
	course: { id: string; title: string };
	canManage: boolean;
	exams: MockExamEntry[];
	candidates: MockCandidate[];
	/** Original exam tasks that a calibration exam can draw from. */
	calibrationTasks: number;
}

export interface MockOverviewPart {
	ordinal: number;
	points: number;
	grading: MockGrading;
}

export interface SittingPart {
	id: string;
	ordinal: number;
	points: number;
	task: CurrentTask;
	/** What the person saved before, in the plain value of the answer input. */
	saved: unknown;
}

export interface ResultPart {
	id: string;
	ordinal: number;
	points: number;
	awarded: number | null;
	outcome: PartOutcome;
	/** Where the verdict comes from: the checker, the key, the tests, or the person themselves. */
	source: string | null;
	grading: MockGrading;
	/** The person may give their own points: a part judged by self-assessment, or one no checker could decide. */
	selfAssessable: boolean;
	selfPoints: number | null;
	promptHtml: SafeHtml | null;
	referenceHtml: SafeHtml | null;
}

export interface PredictedBand extends ReadinessBand {
	/** The band was shifted by earlier sittings (from `readiness.min_sittings_to_calibrate` on). */
	calibrated: boolean;
	/** Graded sittings before this one, and how many the shift needs; absent on older sittings. */
	sittings?: number;
	sittingsNeeded?: number;
}

export type MockExamPage =
	| {
			state: 'start';
			course: { id: string; title: string };
			exam: {
				id: string;
				title: string;
				durationMinutes: number;
				totalPoints: number;
				partCount: number;
			};
			/** For owners and editors: the shape of the exam without its tasks. */
			overview: MockOverviewPart[] | null;
	  }
	| {
			state: 'sitting';
			course: { id: string; title: string; locale: string };
			exam: {
				id: string;
				title: string;
				durationMinutes: number;
				totalPoints: number;
				partCount: number;
			};
			/** Milliseconds since the epoch: the end fixed by the server, and the server's clock when this was made. */
			deadlineAt: number;
			serverNow: number;
			parts: SittingPart[];
	  }
	| {
			state: 'result';
			course: { id: string; title: string; locale: string };
			exam: {
				id: string;
				title: string;
				durationMinutes: number;
				totalPoints: number;
				partCount: number;
			};
			parts: ResultPart[];
			awarded: number;
			total: number;
			percent: number;
			/** Parts that are not decided yet; the result is final when there are none. */
			open: number;
			final: boolean;
			predicted: PredictedBand;
			comparison: BandComparison | null;
	  };

export interface CalibrationRow {
	skillId: string;
	name: string;
	variantRate: number | null;
	examRate: number | null;
	variantAttempts: number;
	examAttempts: number;
	gap: number | null;
	deviation: 'variants_easier' | 'variants_harder' | 'aligned' | 'insufficient';
}

export interface CalibrationPage {
	course: { id: string; title: string };
	canManage: boolean;
	rows: CalibrationRow[];
	calibrationTasks: number;
}
