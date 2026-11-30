import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import FieldHost from './testing/FieldHost.svelte';
import Input from './Input.svelte';
import Select from './Select.svelte';
import Textarea from './Textarea.svelte';

describe('Input', () => {
	it('is a native input and keeps the attributes it is given', async () => {
		const screen = await render(Input, {
			'aria-label': 'Code',
			type: 'text',
			inputmode: 'numeric',
			autocomplete: 'one-time-code',
			maxlength: 6,
			name: 'code'
		});
		const input = screen.getByLabelText('Code').element() as HTMLInputElement;
		expect(input.tagName).toBe('INPUT');
		expect(input.inputMode).toBe('numeric');
		expect(input.autocomplete).toBe('one-time-code');
		expect(input.maxLength).toBe(6);
		expect(input.name).toBe('code');
	});

	it('takes what is typed, and reports it through its binding', async () => {
		const screen = await render(FieldHost, { value: '' });
		await screen.getByLabelText('Email address').fill('ada@example.test');
		await expect.element(screen.getByLabelText('Email address')).toHaveValue('ada@example.test');
	});

	it('sets the one-time code large and spaced, in the monospaced face', async () => {
		const screen = await render(Input, { 'aria-label': 'Code', variant: 'code' });
		const style = getComputedStyle(screen.getByLabelText('Code').element());
		expect(style.fontFamily).toContain('Roboto Mono');
		expect(style.textAlign).toBe('center');
		expect(style.letterSpacing).not.toBe('normal');
	});

	it('is 48 px high, or 40 px when dense', async () => {
		const regular = await render(Input, { 'aria-label': 'Regular' });
		const dense = await render(Input, { 'aria-label': 'Dense', size: 'dense' });
		const height = (element: Element) => element.getBoundingClientRect().height;
		expect(height(regular.getByLabelText('Regular').element())).toBeGreaterThanOrEqual(48);
		expect(height(dense.getByLabelText('Dense').element())).toBeGreaterThanOrEqual(40);
		expect(height(dense.getByLabelText('Dense').element())).toBeLessThan(48);
	});

	it('is drawn with a visible edge, a muted read-only state and a flat disabled one', async () => {
		const screen = await render(Input, { 'aria-label': 'State', readonly: true, value: 'fixed' });
		const style = getComputedStyle(screen.getByLabelText('State').element());
		expect(style.borderTopWidth).toBe('2px');
		const normal = await render(Input, { 'aria-label': 'Normal', value: 'x' });
		const normalStyle = getComputedStyle(normal.getByLabelText('Normal').element());
		expect(style.color).not.toBe(normalStyle.color);
		// What cannot be changed is sunken, so that it is not taken for a field to fill in.
		expect(style.backgroundColor).not.toBe(normalStyle.backgroundColor);
		const disabled = await render(Input, { 'aria-label': 'Off', disabled: true });
		await expect.element(disabled.getByLabelText('Off')).toBeDisabled();
	});

	it('gives its element to whoever asks for it with bind:ref', async () => {
		const screen = await render(Input, { 'aria-label': 'Focusable' });
		const input = screen.getByLabelText('Focusable').element();
		(input as HTMLInputElement).focus();
		expect(document.activeElement).toBe(input);
	});
});

describe('Input with suggestions', () => {
	const zones = ['Africa/Abidjan', 'Asia/Tokyo', 'Europe/Berlin'];

	it('is the native combobox: free text with a datalist to pick from', async () => {
		const screen = await render(Input, {
			'aria-label': 'Time zone',
			suggestions: zones,
			suggestionsLabel: 'Time zone list'
		});
		const input = screen.getByLabelText('Time zone').element() as HTMLInputElement;
		const list = input.list;
		expect(list).not.toBeNull();
		expect([...list!.options].map((option) => option.value)).toEqual(zones);
		expect(list!.getAttribute('aria-label')).toBe('Time zone list');
		// Anything can still be typed: the server checks it.
		await screen.getByLabelText('Time zone').fill('Mars/Base');
		expect(input.value).toBe('Mars/Base');
	});

	it('has no list when it has no suggestions', async () => {
		const screen = await render(Input, { 'aria-label': 'Name' });
		expect(screen.container.querySelector('datalist')).toBeNull();
		expect(screen.getByLabelText('Name').element().hasAttribute('list')).toBe(false);
	});

	it('gives every list an id of its own', async () => {
		const first = await render(Input, { 'aria-label': 'First', suggestions: zones });
		const second = await render(Input, { 'aria-label': 'Second', suggestions: zones });
		const ids = [first, second].map((screen) => screen.container.querySelector('datalist')!.id);
		expect(new Set(ids).size).toBe(2);
	});

	it('takes a list that arrives later, as when the page becomes interactive', async () => {
		const screen = await render(Input, { 'aria-label': 'Time zone' });
		expect(screen.container.querySelector('datalist')).toBeNull();
		await screen.rerender({ suggestions: zones });
		expect(screen.container.querySelectorAll('datalist option')).toHaveLength(3);
	});
});

describe('Textarea', () => {
	it('is a native text area of the given height, tied to its Field', async () => {
		const screen = await render(FieldHost, { control: 'textarea', label: 'Note' });
		const area = screen.getByLabelText('Note').element() as HTMLTextAreaElement;
		expect(area.tagName).toBe('TEXTAREA');
		await screen.getByLabelText('Note').fill('Line one\nLine two');
		expect(area.value).toBe('Line one\nLine two');
		const rows = await render(Textarea, { 'aria-label': 'Rows', rows: 8 });
		expect((rows.getByLabelText('Rows').element() as HTMLTextAreaElement).rows).toBe(8);
	});
});

describe('Select', () => {
	const options = [
		{ value: 'de', label: 'Deutsch', lang: 'de' },
		{ value: 'en', label: 'English', lang: 'en' }
	];

	it('is a native select with its options, and the value it is given is the one shown', async () => {
		const screen = await render(Select, { 'aria-label': 'Language', options, value: 'en' });
		const select = screen.getByLabelText('Language').element() as HTMLSelectElement;
		expect(select.tagName).toBe('SELECT');
		expect([...select.options].map((option) => option.value)).toEqual(['de', 'en']);
		expect(select.value).toBe('en');
		expect(select.options[0]?.lang).toBe('de');
	});

	it('tells the screen what was chosen', async () => {
		const onchange = vi.fn();
		const screen = await render(Select, { 'aria-label': 'Language', options, onchange });
		await screen.getByLabelText('Language').selectOptions('en');
		expect(onchange).toHaveBeenCalledOnce();
		expect((screen.getByLabelText('Language').element() as HTMLSelectElement).value).toBe('en');
	});

	it('can be driven from the keyboard', async () => {
		const screen = await render(Select, { 'aria-label': 'Language', options, value: 'de' });
		(screen.getByLabelText('Language').element() as HTMLSelectElement).focus();
		await userEvent.keyboard('{ArrowDown}');
		expect((screen.getByLabelText('Language').element() as HTMLSelectElement).value).toBe('en');
	});

	it('groups a long list, as for the time zones', async () => {
		const screen = await render(Select, {
			'aria-label': 'Time zone',
			options: [
				{
					label: 'Europe',
					options: [
						{ value: 'Europe/Berlin', label: 'Berlin' },
						{ value: 'Europe/Paris', label: 'Paris' }
					]
				},
				{ label: 'Asia', options: [{ value: 'Asia/Tokyo', label: 'Tokyo' }] }
			],
			value: 'Asia/Tokyo'
		});
		const select = screen.getByLabelText('Time zone').element() as HTMLSelectElement;
		expect([...select.querySelectorAll('optgroup')].map((group) => group.label)).toEqual([
			'Europe',
			'Asia'
		]);
		expect(select.value).toBe('Asia/Tokyo');
	});

	it('is disabled, with its arrow, until it can be used', async () => {
		const screen = await render(Select, { 'aria-label': 'Language', options, disabled: true });
		await expect.element(screen.getByLabelText('Language')).toBeDisabled();
	});

	it('is as wide as its content when it is inline, and the whole row otherwise', async () => {
		const host = document.createElement('div');
		host.style.width = '600px';
		document.body.append(host);
		const full = await render(Select, { 'aria-label': 'Full', options }, { baseElement: host });
		const inline = await render(
			Select,
			{ 'aria-label': 'Inline', options, inline: true },
			{ baseElement: host }
		);
		const width = (label: string, screen: typeof full) =>
			screen.getByLabelText(label).element().getBoundingClientRect().width;
		expect(width('Full', full)).toBeGreaterThan(500);
		expect(width('Inline', inline)).toBeLessThan(300);
		host.remove();
	});
});
