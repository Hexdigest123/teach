import { createRawSnippet } from 'svelte';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import ErrorState from './ErrorState.svelte';
import ListHost from './testing/ListHost.svelte';
import PageHeader from './PageHeader.svelte';
import PageSkeleton from './PageSkeleton.svelte';

const raw = (html: string) => createRawSnippet(() => ({ render: () => html }));

describe('PageHeader', () => {
	it('is the h1 of the page, with the sentence under it', async () => {
		const screen = await render(PageHeader, { title: 'Settings', text: 'Your account.' });
		await expect.element(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
		await expect.element(screen.getByText('Your account.')).toBeVisible();
	});

	it.each([2, 3] as const)('is an h%d when it is not the page', async (level) => {
		const screen = await render(PageHeader, { title: 'Sample', level });
		await expect.element(screen.getByRole('heading', { level, name: 'Sample' })).toBeVisible();
		expect(screen.getByRole('heading', { level: 1 }).elements()).toHaveLength(0);
	});

	it('is one heading and nothing else when it has no sentence', async () => {
		const screen = await render(PageHeader, { title: 'Settings' });
		expect(screen.getByRole('heading').elements()).toHaveLength(1);
		expect(screen.container.querySelectorAll('p')).toHaveLength(0);
	});

	it('takes paragraphs in place of a sentence', async () => {
		const screen = await render(PageHeader, {
			title: 'Welcome',
			children: raw('<div><p>First.</p><p>Second.</p></div>')
		});
		expect(screen.container.querySelectorAll('p')).toHaveLength(2);
	});

	it('is larger as a display than as a heading', async () => {
		const display = await render(PageHeader, { title: 'A', size: 'display' });
		const heading = await render(PageHeader, { title: 'B', size: 'heading' });
		const size = (screen: typeof display) =>
			parseFloat(getComputedStyle(screen.container.querySelector('h1')!).fontSize);
		expect(size(display)).toBeGreaterThan(size(heading));
	});

	it('takes the focus from a script and is not a stop of the tab key', async () => {
		const screen = await render(PageHeader, { title: 'Done', focusable: true });
		const heading = screen.getByRole('heading').element() as HTMLElement;
		expect(heading.getAttribute('tabindex')).toBe('-1');
		heading.focus();
		expect(document.activeElement).toBe(heading);
	});

	it('is not focusable unless it is asked to be', async () => {
		const screen = await render(PageHeader, { title: 'Done' });
		expect(screen.getByRole('heading').element().hasAttribute('tabindex')).toBe(false);
	});

	it('keeps a long name inside the page', async () => {
		const screen = await render(PageHeader, { title: `Welcome, ${'x'.repeat(200)}` });
		const heading = screen.getByRole('heading').element();
		expect(heading.scrollWidth).toBeLessThanOrEqual(heading.clientWidth);
	});
});

describe('ErrorState', () => {
	const props = {
		title: 'That did not work',
		text: 'The page could not be loaded. Try again.',
		retryLabel: 'Try again',
		detailsLabel: 'Technical details',
		details: 'Status 500: Internal Error'
	};

	it('says what failed and what to do, as an alert', async () => {
		const screen = await render(ErrorState, { ...props, onretry: () => {} });
		const alert = screen.getByRole('alert');
		await expect.element(alert).toBeVisible();
		await expect.element(screen.getByRole('heading', { name: 'That did not work' })).toBeVisible();
		expect(alert.element().textContent).toContain('The page could not be loaded.');
	});

	it('is an h1 for a page, and a lower heading when it is shown inside another page', async () => {
		const page = await render(ErrorState, { ...props, onretry: () => {} });
		await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible();
		const nested = await render(ErrorState, { ...props, onretry: () => {}, level: 3 });
		await expect.element(nested.getByRole('heading', { level: 3 })).toBeVisible();
	});

	it('retries when the button is pressed, once the page is interactive', async () => {
		const onretry = vi.fn();
		const screen = await render(ErrorState, { ...props, onretry });
		const retry = screen.getByRole('button', { name: 'Try again' });
		await vi.waitFor(() => expect(retry.element()).toBeEnabled());
		await retry.click();
		expect(onretry).toHaveBeenCalledOnce();
	});

	it('leads to an address when it has one, without waiting for the page to be interactive', async () => {
		const screen = await render(ErrorState, { ...props, href: '/', icon: 'home' });
		const link = screen.getByRole('link', { name: 'Try again' });
		await expect.element(link).toBeVisible();
		expect(link.element().getAttribute('href')).toBe('/');
		expect(screen.getByRole('button').elements()).toHaveLength(0);
	});

	it('keeps the technical details behind a disclosure', async () => {
		const screen = await render(ErrorState, { ...props, onretry: () => {} });
		await expect.element(screen.getByText('Status 500: Internal Error')).not.toBeVisible();
		await screen.getByText('Technical details').click();
		await expect.element(screen.getByText('Status 500: Internal Error')).toBeVisible();
	});

	it('has no disclosure when there are no details', async () => {
		const screen = await render(ErrorState, {
			title: 'x',
			text: 'y',
			retryLabel: 'Retry',
			onretry: () => {}
		});
		expect(screen.container.querySelectorAll('details')).toHaveLength(0);
	});

	it('has the dense button for review and admin screens', async () => {
		const regular = await render(ErrorState, { ...props, onretry: () => {} });
		const dense = await render(ErrorState, { ...props, onretry: () => {}, size: 'dense' });
		const height = (screen: typeof regular) =>
			screen.container.querySelector('button')!.getBoundingClientRect().height;
		expect(height(regular)).toBeGreaterThan(height(dense));
	});
});

describe('PageSkeleton', () => {
	it('says once that the page is loading, as a status', async () => {
		const screen = await render(PageSkeleton, { label: 'Loading' });
		await expect.element(screen.getByRole('status')).toHaveTextContent('Loading');
	});

	it('draws a title and as many rows as it is told to, none of them read out', async () => {
		const screen = await render(PageSkeleton, { label: 'Loading', rows: 4 });
		const outlines = screen.container.querySelectorAll('.skeleton');
		expect(outlines).toHaveLength(5);
		for (const outline of outlines) expect(outline.getAttribute('aria-hidden')).toBe('true');
	});

	it('draws rows of the height it is given', async () => {
		const screen = await render(PageSkeleton, { label: 'Loading', rows: 1, rowHeight: '2.75rem' });
		const rows = screen.container.querySelectorAll('.skeleton');
		const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
		expect(rows[1].getBoundingClientRect().height).toBeCloseTo(2.75 * rem, 0);
	});
});

describe('ItemList', () => {
	it('is a list named for what it holds, with one item for each', async () => {
		const screen = await render(ListHost);
		await expect.element(screen.getByRole('list', { name: 'Your devices' })).toBeVisible();
		expect(screen.getByRole('listitem').elements()).toHaveLength(2);
		await expect.element(screen.getByText('Work laptop')).toBeVisible();
	});

	it('puts the actions of an item beside its details', async () => {
		const screen = await render(ListHost);
		const item = screen.getByRole('listitem').first().element();
		expect(item.querySelector('p')?.textContent).toBe('Work laptop');
		expect(item.querySelector('button')?.textContent).toBe('Remove Work laptop');
		const [text, button] = [item.querySelector('p')!, item.querySelector('button')!];
		expect(button.getBoundingClientRect().left).toBeGreaterThan(text.getBoundingClientRect().left);
	});

	it('has no actions column when there are no actions', async () => {
		const screen = await render(ListHost, { withActions: false });
		expect(screen.container.querySelectorAll('.actions')).toHaveLength(0);
	});

	it('draws a card for each item, with the two-pixel border of a card', async () => {
		const screen = await render(ListHost);
		const style = getComputedStyle(screen.getByRole('listitem').first().element());
		expect(style.borderTopWidth).toBe('2px');
	});

	it('is an empty list, not an error, for no items', async () => {
		const screen = await render(ListHost, { items: [] });
		expect(screen.getByRole('listitem').elements()).toHaveLength(0);
	});
});
