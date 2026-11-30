import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import Page from './+page.svelte';

const data = {
	course: { id: 'c1', title: 'Analysis' },
	canManage: true,
	exams: [],
	candidates: [
		{ id: 't1', label: 'First task', answerType: 'number' },
		{ id: 't2', label: 'Second task', answerType: 'number' }
	],
	calibrationTasks: 0
};

describe('mock exam page', () => {
	it('mounts the create form with no task chosen and shows points for a chosen task', async () => {
		const screen = await render(Page, { data, form: null } as never);
		const first = screen.getByRole('checkbox', { name: 'First task' });
		await expect.element(first).not.toBeChecked();
		expect(screen.container.querySelector('[name="points-t1"]')).toBeNull();
		await first.click();
		await expect.element(first).toBeChecked();
		expect(screen.container.querySelector('[name="points-t1"]')).not.toBeNull();
		expect(screen.container.querySelector('[name="points-t2"]')).toBeNull();
	});
});
