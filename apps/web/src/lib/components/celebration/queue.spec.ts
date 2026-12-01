import { describe, expect, it, vi } from 'vitest';
import { CelebrationQueue, type CelebrationEvent } from './queue.ts';

const event = (kind: CelebrationEvent['kind'], key: string): CelebrationEvent => ({ kind, key });

describe('CelebrationQueue', () => {
	it('holds everything until the session has ended', () => {
		const queue = new CelebrationQueue({ mode: 'full' });
		queue.push(event('quest', 'finish_session'));
		queue.push(event('badge', 'first_session'));
		expect(queue.size).toBe(2);
		expect(queue.peek()).toBeNull();
		expect(queue.next()).toBeNull();
		queue.release();
		expect(queue.peek()?.key).toBe('finish_session');
	});

	it('plays the session first, then the lesson, skills, the streak, the quests and the badges last', () => {
		const queue = new CelebrationQueue({ mode: 'full' });
		queue.push(event('badge', 'first_session'));
		queue.push(event('lesson', 'now'));
		queue.push(event('quest', 'finish_session'));
		queue.push(event('streak', '7'));
		queue.push(event('consolidating', 'skill-1'));
		queue.push(event('mastered', 'skill-2'));
		queue.push(event('session', 'now'));
		queue.release();
		const order: string[] = [];
		for (let item = queue.next(); item; item = queue.next()) order.push(item.kind);
		expect(order).toEqual([
			'session',
			'lesson',
			'mastered',
			'consolidating',
			'streak',
			'quest',
			'badge'
		]);
	});

	it('gives every event its fixed size', () => {
		const queue = new CelebrationQueue({ mode: 'full' });
		for (const kind of ['session', 'mastered', 'streak', 'badge', 'quest'] as const) {
			queue.push(event(kind, kind));
		}
		const sizes = Object.fromEntries(queue.waiting.map((item) => [item.kind, item.size]));
		expect(sizes).toEqual({
			session: 'large',
			mastered: 'large',
			streak: 'medium',
			badge: 'medium',
			quest: 'medium'
		});
	});

	it('shows an event once', () => {
		const queue = new CelebrationQueue({ mode: 'full' });
		expect(queue.push(event('badge', 'steady:1'))).toBe(true);
		expect(queue.push(event('badge', 'steady:1'))).toBe(false);
		expect(queue.push(event('badge', 'steady:2'))).toBe(true);
		expect(queue.size).toBe(2);
	});

	describe('the game elements setting', () => {
		it('full: events animate', () => {
			const queue = new CelebrationQueue({ mode: 'full', reducedMotion: false });
			queue.push(event('session', 'now'));
			expect(queue.level).toBe('full');
			expect(queue.waiting.map((item) => item.animate)).toEqual([true]);
		});

		it('calm: events are queued and shown, and none of them moves', () => {
			const queue = new CelebrationQueue({ mode: 'calm' });
			queue.push(event('session', 'now'));
			queue.push(event('badge', 'steady:1'));
			expect(queue.level).toBe('state');
			expect(queue.size).toBe(2);
			expect(queue.waiting.every((item) => !item.animate)).toBe(true);
		});

		it('full with reduced motion behaves as calm', () => {
			const queue = new CelebrationQueue({ mode: 'full', reducedMotion: true });
			queue.push(event('mastered', 'skill'));
			expect(queue.waiting.map((item) => item.animate)).toEqual([false]);
		});

		it('off: nothing is queued, so nothing is celebrated', () => {
			const onchange = vi.fn();
			const queue = new CelebrationQueue({ mode: 'off', onchange });
			for (const kind of ['session', 'mastered', 'streak', 'quest', 'badge'] as const) {
				expect(queue.push(event(kind, kind))).toBe(false);
			}
			queue.release();
			expect(queue.size).toBe(0);
			expect(queue.peek()).toBeNull();
			expect(onchange).toHaveBeenCalledTimes(1);
		});
	});

	describe('on navigation', () => {
		it('clear throws away what waits, and the queue holds again', () => {
			const queue = new CelebrationQueue({ mode: 'full' });
			queue.push(event('badge', 'first_session'));
			queue.release();
			queue.clear();
			expect(queue.size).toBe(0);
			expect(queue.held).toBe(true);
			expect(queue.peek()).toBeNull();
		});

		it('clear forgets what was seen, so a new session can celebrate the same thing', () => {
			const queue = new CelebrationQueue({ mode: 'full' });
			queue.push(event('badge', 'first_session'));
			queue.clear();
			expect(queue.push(event('badge', 'first_session'))).toBe(true);
		});

		it('clearing an empty queue changes nothing', () => {
			const onchange = vi.fn();
			new CelebrationQueue({ mode: 'full', onchange }).clear();
			expect(onchange).not.toHaveBeenCalled();
		});
	});

	it('starts over with the reduced-motion preference the page found', () => {
		const queue = new CelebrationQueue({ mode: 'full' });
		queue.push(event('badge', 'steady:1'));
		queue.reset({ mode: 'full', reducedMotion: true });
		expect(queue.size).toBe(0);
		expect(queue.level).toBe('state');
		queue.push(event('badge', 'steady:1'));
		expect(queue.waiting.map((item) => item.animate)).toEqual([false]);
	});

	it('reports every change', () => {
		const onchange = vi.fn();
		const queue = new CelebrationQueue({ mode: 'full', onchange });
		queue.push(event('quest', 'finish_session'));
		queue.release();
		queue.next();
		expect(onchange).toHaveBeenCalledTimes(3);
	});
});
