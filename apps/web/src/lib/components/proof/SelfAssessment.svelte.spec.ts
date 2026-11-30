import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import SelfAssessment from './SelfAssessment.svelte';

const criteria = [
	{ id: 'a', text: 'Sets up the claim', points: 1 },
	{ id: 'b', text: 'Concludes', points: 2 }
];

describe('SelfAssessment', () => {
	it('lists the criteria unticked and reports the ticked ones on submit', async () => {
		const onsubmit = vi.fn();
		const screen = await render(SelfAssessment, { criteria, onsubmit });
		const boxes = screen.getByRole('checkbox');
		expect(boxes.elements()).toHaveLength(2);
		expect(screen.getByRole('checkbox', { checked: true }).elements()).toHaveLength(0);

		await userEvent.click(screen.getByRole('checkbox').nth(1));
		await userEvent.click(screen.getByRole('button'));
		expect(onsubmit).toHaveBeenCalledWith(['b']);
	});

	it('submits an empty list when nothing is ticked: that is an honest assessment too', async () => {
		const onsubmit = vi.fn();
		const screen = await render(SelfAssessment, { criteria, onsubmit });
		await userEvent.click(screen.getByRole('button'));
		expect(onsubmit).toHaveBeenCalledWith([]);
	});
});
