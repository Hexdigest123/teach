import { describe, expect, it } from 'vitest';
import { courseRecompute, jobDefinitions } from '@teach/jobs';
import { handlers } from './index';

describe('the recompute job', () => {
	it('is a known kind with a handler', () => {
		expect(jobDefinitions['course.recompute']).toBe(courseRecompute);
		expect(typeof handlers['course.recompute']).toBe('function');
	});

	it('takes a course, a mode and an optional learner and policy version', () => {
		const course = '2b1c0f7e-6a52-4f0e-9d35-3d9b6f5f7a10';
		const parsed = courseRecompute.input.parse({ courseId: course, mode: 'rebuild' });
		expect(parsed).toEqual({ courseId: course, mode: 'rebuild', reason: 'manual' });
		expect(() => courseRecompute.input.parse({ courseId: 'x', mode: 'rebuild' })).toThrow();
		expect(() => courseRecompute.input.parse({ courseId: course, mode: 'repair' })).toThrow();
	});
});
