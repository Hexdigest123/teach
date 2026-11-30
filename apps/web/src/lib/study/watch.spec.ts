import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttemptState } from './types.ts';
import { watchAttempt } from './watch.ts';

const resolved = {
	status: 'resolved',
	verdict: { attemptId: 'a1', outcome: 'correct' }
} as unknown as AttemptState;

function fakes(answers: AttemptState[]) {
	const listeners = new Map<string, (event: MessageEvent<string>) => void>();
	const source = {
		addEventListener: (name: string, listener: (event: MessageEvent<string>) => void) => {
			listeners.set(name, listener);
		},
		close: vi.fn()
	};
	const fetched: string[] = [];
	const send = vi.fn((url: string | URL | Request) => {
		fetched.push(typeof url === 'string' ? url : url instanceof URL ? url.href : url.url);
		const state = answers.shift() ?? answers[0] ?? { status: 'pending', attemptId: 'a1' };
		return Promise.resolve(new Response(JSON.stringify(state)));
	}) as unknown as typeof fetch;
	return { listeners, source, fetched, send };
}

const message = (data: unknown) =>
	({ data: JSON.stringify({ channel: 'user:x', data }) }) as MessageEvent<string>;

describe('watchAttempt', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('reads the attempt when the event stream says the check job has finished', async () => {
		const f = fakes([resolved]);
		const onstate = vi.fn();
		const stop = watchAttempt({
			courseId: 'c1',
			attemptId: 'a1',
			onstate,
			fetch: f.send,
			eventSource: () => f.source
		});
		// The event of another attempt is not ours.
		f.listeners.get('job.succeeded')!(message({ kind: 'study.check', entityId: 'other' }));
		expect(f.fetched).toHaveLength(0);
		f.listeners.get('job.succeeded')!(message({ kind: 'study.check', entityId: 'a1' }));
		await vi.waitFor(() => expect(onstate).toHaveBeenCalledWith(resolved));
		expect(f.fetched).toEqual(['/courses/c1/study/attempt/a1']);
		expect(f.source.close).toHaveBeenCalled();
		stop();
	});

	it('polls beside the stream, so that a lost event does not leave the answer pending', async () => {
		const f = fakes([{ status: 'pending', attemptId: 'a1' }, resolved]);
		const onstate = vi.fn();
		watchAttempt({
			courseId: 'c1',
			attemptId: 'a1',
			onstate,
			pollMs: 1000,
			fetch: f.send,
			eventSource: () => f.source
		});
		await vi.advanceTimersByTimeAsync(1000);
		expect(onstate).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1000);
		expect(onstate).toHaveBeenCalledWith(resolved);
		const calls = f.fetched.length;
		await vi.advanceTimersByTimeAsync(5000);
		expect(f.fetched).toHaveLength(calls);
	});

	it('waits for the job of the explanation when it is told to, and for the explanation', async () => {
		const pending = {
			status: 'resolved',
			verdict: { attemptId: 'a1', explanation: { state: 'pending' } }
		} as unknown as AttemptState;
		const ready = {
			status: 'resolved',
			verdict: { attemptId: 'a1', explanation: { state: 'ready' } }
		} as unknown as AttemptState;
		const f = fakes([pending, ready]);
		const onstate = vi.fn();
		watchAttempt({
			courseId: 'c1',
			attemptId: 'a1',
			kind: 'explain.attempt',
			done: (state) =>
				state.status === 'resolved' && state.verdict.explanation?.state !== 'pending',
			onstate,
			fetch: f.send,
			eventSource: () => f.source
		});
		// The end of the check job is not the end of this wait.
		f.listeners.get('job.succeeded')!(message({ kind: 'study.check', entityId: 'a1' }));
		expect(f.fetched).toHaveLength(0);
		f.listeners.get('job.succeeded')!(message({ kind: 'explain.attempt', entityId: 'a1' }));
		await vi.waitFor(() => expect(f.fetched).toHaveLength(1));
		// Still pending: it goes on waiting, and the next event or poll brings the text.
		expect(onstate).not.toHaveBeenCalled();
		f.listeners.get('job.succeeded')!(message({ kind: 'explain.attempt', entityId: 'a1' }));
		await vi.waitFor(() => expect(onstate).toHaveBeenCalledWith(ready));
	});

	it('stops asking when it is stopped', async () => {
		const f = fakes([{ status: 'pending', attemptId: 'a1' }]);
		const stop = watchAttempt({
			courseId: 'c1',
			attemptId: 'a1',
			onstate: vi.fn(),
			pollMs: 1000,
			fetch: f.send,
			eventSource: () => f.source
		});
		stop();
		await vi.advanceTimersByTimeAsync(5000);
		expect(f.fetched).toHaveLength(0);
	});
});
