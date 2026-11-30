import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import FieldHost from './testing/FieldHost.svelte';
import Input from './Input.svelte';

const describedby = (element: Element) =>
	(element.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);

describe('Field', () => {
	it.each(['input', 'select', 'textarea'] as const)(
		'ties its label to the %s inside it',
		async (control) => {
			const screen = await render(FieldHost, { control, label: 'The control' });
			const element = screen.getByLabelText('The control').element();
			// The select is our own listbox: a button with the role of a combobox.
			expect(element.tagName.toLowerCase()).toBe(control === 'select' ? 'button' : control);
			const label = screen.container.querySelector('label');
			expect(label?.getAttribute('for')).toBe(element.id);
			expect(element.id).not.toBe('');
		}
	);

	it('gives every field an id of its own', async () => {
		const first = await render(FieldHost, { label: 'First' });
		const second = await render(FieldHost, { label: 'Second' });
		const ids = [
			first.getByLabelText('First').element().id,
			second.getByLabelText('Second').element().id
		];
		expect(new Set(ids).size).toBe(2);
	});

	it('uses the id it is given', async () => {
		const screen = await render(FieldHost, { id: 'invite-email' });
		expect(screen.getByLabelText('Email address').element().id).toBe('invite-email');
	});

	it('points the control at its hint, and says nothing about errors while there is none', async () => {
		const screen = await render(FieldHost, { hint: 'We never share it.' });
		const input = screen.getByLabelText('Email address').element();
		const ids = describedby(input);
		expect(ids).toHaveLength(1);
		expect(document.getElementById(ids[0] ?? '')?.textContent).toBe('We never share it.');
		expect(input.hasAttribute('aria-invalid')).toBe(false);
	});

	it('marks the control invalid and points it at the error, after the hint', async () => {
		const screen = await render(FieldHost, {
			hint: 'We never share it.',
			error: 'Enter an address with an at sign.'
		});
		const input = screen.getByLabelText('Email address').element();
		expect(input.getAttribute('aria-invalid')).toBe('true');
		const [hint, error] = describedby(input).map((id) => document.getElementById(id));
		expect(hint?.textContent).toBe('We never share it.');
		expect(error?.textContent?.trim()).toBe('Enter an address with an at sign.');
	});

	it('announces the error as an alert, so that it is read out when it appears', async () => {
		const screen = await render(FieldHost, { error: null });
		expect(screen.getByRole('alert').elements()).toHaveLength(0);
		await screen.rerender({ error: 'Enter your name.' });
		await expect.element(screen.getByRole('alert')).toHaveTextContent('Enter your name.');
		// The control points at the very element that is announced.
		const input = screen.getByLabelText('Email address').element();
		const alertId = screen.getByRole('alert').element().id;
		expect(describedby(input)).toContain(alertId);
	});

	it('follows the error when it appears and goes away', async () => {
		const screen = await render(FieldHost, { error: null });
		const input = screen.getByLabelText('Email address').element();
		expect(input.hasAttribute('aria-invalid')).toBe(false);
		await screen.rerender({ error: 'Something is wrong.' });
		expect(input.getAttribute('aria-invalid')).toBe('true');
		await screen.rerender({ error: null });
		expect(input.hasAttribute('aria-invalid')).toBe(false);
		expect(input.hasAttribute('aria-describedby')).toBe(false);
	});

	it('adds the ids of other elements that describe the control', async () => {
		const screen = await render(FieldHost, { describedby: 'code-help', hint: 'A hint' });
		const ids = describedby(screen.getByLabelText('Email address').element());
		expect(ids).toHaveLength(2);
		expect(ids).toContain('code-help');
	});

	it('keeps a hidden label for assistive technology, and takes no room for it', async () => {
		const screen = await render(FieldHost, { label: 'Language', labelHidden: true });
		const input = screen.getByLabelText('Language').element();
		expect(input).toBeTruthy();
		const box = screen.container.querySelector('label')!.getBoundingClientRect();
		expect(box.width).toBeLessThanOrEqual(1);
		expect(box.height).toBeLessThanOrEqual(1);
	});

	it('leaves an Input that stands alone without wiring it does not have', async () => {
		const screen = await render(Input, { name: 'q', 'aria-label': 'Search' });
		const input = screen.getByLabelText('Search').element();
		expect(input.hasAttribute('aria-describedby')).toBe(false);
		expect(input.hasAttribute('aria-invalid')).toBe(false);
	});
});
