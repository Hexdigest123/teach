import { describe, expect, it } from 'vitest';
import {
	failureOfStatus,
	parseTutorLine,
	readTutorStream,
	type TutorStreamEvent
} from './tutor-stream';

const streamOf = (...parts: string[]) =>
	new ReadableStream<Uint8Array>({
		start(controller) {
			for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
			controller.close();
		}
	});

describe('the tutor stream', () => {
	it('reads events that arrive split across chunks', async () => {
		const events: TutorStreamEvent[] = [];
		await readTutorStream(
			streamOf('{"t":"text","d":"Hel', 'lo"}\n{"t":"te', 'xt","d":" you"}\n{"t":"end"}\n'),
			(event) => events.push(event)
		);
		expect(events).toEqual([{ t: 'text', d: 'Hello' }, { t: 'text', d: ' you' }, { t: 'end' }]);
	});

	it('reads a last line that has no newline', async () => {
		const events: TutorStreamEvent[] = [];
		await readTutorStream(streamOf('{"t":"stopped"}'), (event) => events.push(event));
		expect(events).toEqual([{ t: 'stopped' }]);
	});

	it('ignores what is not an event', () => {
		expect(parseTutorLine('nonsense')).toBeNull();
		expect(parseTutorLine('{"t":"text"}')).toBeNull();
		expect(parseTutorLine('{"t":"error"}')).toEqual({ t: 'error', reason: 'failed' });
	});

	it('names why a request was refused', () => {
		expect(failureOfStatus(429)).toBe('budget');
		expect(failureOfStatus(403)).toBe('refused');
		expect(failureOfStatus(503)).toBe('unavailable');
		expect(failureOfStatus(500)).toBe('failed');
	});
});
