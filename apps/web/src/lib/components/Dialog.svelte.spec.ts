import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import DialogHost from './testing/DialogHost.svelte';

async function open(props: Parameters<typeof render<typeof DialogHost>>[1] = {}) {
	const screen = await render(DialogHost, props);
	const trigger = screen.getByRole('button', { name: 'Open the dialog' });
	await trigger.click();
	return { screen, trigger };
}

describe('Dialog', () => {
	it('is not on screen until it is opened, and then it is named by what it asks', async () => {
		const screen = await render(DialogHost);
		expect(screen.getByRole('dialog').elements()).toHaveLength(0);
		await screen.getByRole('button', { name: 'Open the dialog' }).click();
		const dialog = screen.getByRole('dialog', { name: 'Revoke this invitation?' });
		await expect.element(dialog).toBeVisible();
		expect(dialog.element().textContent).toContain('The link stops working.');
	});

	it('is a modal dialog of the browser', async () => {
		const { screen } = await open();
		const dialog = screen.container.querySelector('dialog')!;
		expect(dialog.open).toBe(true);
		expect(dialog.matches(':modal')).toBe(true);
	});

	it('puts the first focus on the way out, not on the action', async () => {
		const { screen } = await open();
		await expect.element(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
	});

	it('closes with Escape, says so, and gives the focus back to what opened it', async () => {
		const onclose = vi.fn();
		const { screen, trigger } = await open({ onclose });
		await userEvent.keyboard('{Escape}');
		expect(screen.getByRole('dialog').elements()).toHaveLength(0);
		await expect.element(screen.getByTestId('open')).toHaveTextContent('closed');
		expect(onclose).toHaveBeenCalledOnce();
		await expect.element(trigger).toHaveFocus();
	});

	it('closes with the cancel button, and gives the focus back', async () => {
		const { screen, trigger } = await open();
		await screen.getByRole('button', { name: 'Cancel' }).click();
		expect(screen.getByRole('dialog').elements()).toHaveLength(0);
		await expect.element(trigger).toHaveFocus();
	});

	it('leaves the rest of the page out of reach while it is open', async () => {
		const { screen } = await open();
		const other = screen.getByRole('button', { name: 'Another button' }).element() as HTMLElement;
		other.focus();
		expect(document.activeElement).not.toBe(other);
		expect(screen.container.querySelector('dialog')!.contains(document.activeElement)).toBe(true);
	});

	it('keeps the focus inside it while the keyboard moves through it', async () => {
		const { screen } = await open();
		const dialog = screen.container.querySelector('dialog')!;
		for (let step = 0; step < 4; step += 1) {
			await userEvent.keyboard('{Tab}');
			const active = document.activeElement;
			// Past the last control the browser may hand over to its own chrome, which is no element.
			expect(active === document.body || dialog.contains(active)).toBe(true);
		}
	});

	it('names the action by its name and runs it on request', async () => {
		const onconfirm = vi.fn();
		const { screen } = await open({ onconfirm });
		await screen.getByRole('button', { name: 'Revoke' }).click();
		expect(onconfirm).toHaveBeenCalledOnce();
	});

	it('submits the form in its body when the action is pressed, and the form decides what follows', async () => {
		const { screen } = await open({ withForm: true });
		await screen.getByRole('button', { name: 'Revoke' }).click();
		await expect.element(screen.getByTestId('submitted')).toHaveTextContent('invitation-42');
		// The form closed the dialog the way a screen does after its action.
		expect(screen.getByRole('dialog').elements()).toHaveLength(0);
	});

	it('draws a destructive action as the danger button', async () => {
		const { screen } = await open({ tone: 'destructive' });
		await expect
			.element(screen.getByRole('button', { name: 'Revoke' }))
			.toHaveAttribute('data-variant', 'danger');
		await expect
			.element(screen.getByRole('button', { name: 'Cancel' }))
			.toHaveAttribute('data-variant', 'secondary');
		await expect.element(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
	});

	it('draws any other action as the primary button', async () => {
		const { screen } = await open();
		await expect
			.element(screen.getByRole('button', { name: 'Revoke' }))
			.toHaveAttribute('data-variant', 'primary');
	});

	it('shows that the action is under way and takes no second press', async () => {
		const onconfirm = vi.fn();
		const { screen } = await open({ busy: true, onconfirm });
		const confirm = screen.getByRole('button', { name: 'Revoke' });
		await expect.element(confirm).toBeDisabled();
		await expect.element(confirm).toHaveAttribute('aria-busy', 'true');
		expect(onconfirm).not.toHaveBeenCalled();
	});

	it('can be opened again after it was closed', async () => {
		const { screen, trigger } = await open();
		await userEvent.keyboard('{Escape}');
		await trigger.click();
		await expect
			.element(screen.getByRole('dialog', { name: 'Revoke this invitation?' }))
			.toBeVisible();
		await expect.element(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
	});

	it('does not let the page behind it scroll', async () => {
		await open();
		expect(getComputedStyle(document.body).overflow).toBe('hidden');
	});

	describe('a description', () => {
		it('is one more sentence under the title, which the dialog is described by', async () => {
			const { screen } = await open({ description: 'You can change this later.' });
			const dialog = screen.getByRole('dialog', { name: 'Revoke this invitation?' });
			await expect.element(dialog).toHaveAccessibleDescription('You can change this later.');
		});

		it('has no description unless it is given one', async () => {
			const { screen } = await open();
			const dialog = screen.container.querySelector('dialog')!;
			expect(dialog.hasAttribute('aria-describedby')).toBe(false);
		});
	});

	describe('the size of its buttons', () => {
		it.each([
			['dense', 40, 41],
			['regular', 48, 60]
		] as const)('is %s: between %d and %d px high', async (size, least, most) => {
			const { screen } = await open({ size });
			const height = screen
				.getByRole('button', { name: 'Cancel' })
				.element()
				.getBoundingClientRect().height;
			expect(height).toBeGreaterThanOrEqual(least);
			expect(height).toBeLessThan(most);
		});
	});

	describe('the first focus', () => {
		it('goes to the first control of the body when it is asked to', async () => {
			const { screen } = await open({ withField: true, initialFocus: 'content' });
			await expect.element(screen.getByLabelText('Name')).toHaveFocus();
		});

		it('goes to the way out otherwise, even when there is a field', async () => {
			const { screen } = await open({ withField: true });
			await expect.element(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
		});
	});

	describe('its own actions', () => {
		it('stand in place of the two buttons', async () => {
			const { screen } = await open({ ownActions: true });
			expect(screen.getByRole('button', { name: 'Cancel' }).elements()).toHaveLength(0);
			expect(screen.getByRole('button', { name: 'Revoke' }).elements()).toHaveLength(0);
			await expect.element(screen.getByRole('button', { name: 'Use a code' })).toBeVisible();
		});

		it('still close with Escape and give the focus back', async () => {
			const { screen, trigger } = await open({ ownActions: true });
			await userEvent.keyboard('{Escape}');
			expect(screen.getByRole('dialog').elements()).toHaveLength(0);
			await expect.element(trigger).toHaveFocus();
		});

		it('can close the dialog through its binding', async () => {
			const { screen } = await open({ ownActions: true });
			await screen.getByRole('button', { name: 'Not now' }).click();
			expect(screen.getByRole('dialog').elements()).toHaveLength(0);
			await expect.element(screen.getByTestId('open')).toHaveTextContent('closed');
		});
	});

	it('has no footer at all when the body holds everything', async () => {
		const { screen } = await open({ bare: true });
		expect(screen.container.querySelectorAll('.actions')).toHaveLength(0);
		await expect
			.element(screen.getByRole('dialog', { name: 'Revoke this invitation?' }))
			.toBeVisible();
	});
});
