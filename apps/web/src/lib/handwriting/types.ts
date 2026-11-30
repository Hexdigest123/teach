import type { Transcription } from '@teach/handwriting';

/** What the browser is told of one photographed answer. Nothing here names a file on disk. */
export interface CaptureView {
	captureId: string;
	sessionId: string;
	itemId: string;
	/** pending: being read; done: the reading is there; failed: it could not be read. */
	status: 'pending' | 'done' | 'failed';
	/** One entry per page; `available` is false once the photo was removed after its time. */
	pages: { page: number; available: boolean }[];
	transcription: Transcription | null;
	/** The attempt that the confirmed answer made, once there is one. */
	attemptId: string | null;
}
