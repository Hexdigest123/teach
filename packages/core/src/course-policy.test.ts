import { describe, expect, it } from 'vitest';
import { canDoInCourse, courseActions, courseMemberRoles, type CourseAction } from './index';

const allowed: Record<CourseAction, readonly string[]> = {
	view: ['owner', 'editor', 'learner'],
	study: ['owner', 'editor', 'learner'],
	edit_content: ['owner', 'editor'],
	manage_sources: ['owner', 'editor'],
	view_statistics: ['owner', 'editor'],
	manage_members: ['owner'],
	manage_course: ['owner'],
	delete_course: ['owner'],
	leave: ['editor', 'learner'],
	use_board: ['owner', 'editor', 'learner']
};

describe('canDoInCourse', () => {
	for (const action of courseActions) {
		it(`${action}: exactly ${allowed[action].join(', ')}`, () => {
			for (const role of courseMemberRoles) {
				expect(canDoInCourse(role, action)).toBe(allowed[action].includes(role));
			}
		});
		it(`${action}: nobody who is no member`, () => {
			expect(canDoInCourse(null, action)).toBe(false);
			expect(canDoInCourse(undefined, action)).toBe(false);
		});
	}

	it('gives a learner no way to change or see the content of building', () => {
		expect(canDoInCourse('learner', 'edit_content')).toBe(false);
		expect(canDoInCourse('learner', 'view_statistics')).toBe(false);
		expect(canDoInCourse('learner', 'manage_members')).toBe(false);
	});

	it('keeps the owner from leaving', () => {
		expect(canDoInCourse('owner', 'leave')).toBe(false);
	});
});
