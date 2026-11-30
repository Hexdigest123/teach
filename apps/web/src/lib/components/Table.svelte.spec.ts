import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import Pagination from './Pagination.svelte';
import SubNav from './SubNav.svelte';
import TableHost from './testing/TableHost.svelte';

describe('Table', () => {
	it('is a table with a caption, column headers and a header for each row', async () => {
		const screen = await render(TableHost);
		await expect.element(screen.getByRole('table', { name: 'Invitations' })).toBeVisible();
		expect(screen.getByRole('columnheader').elements()).toHaveLength(3);
		await expect.element(screen.getByRole('columnheader', { name: 'Address' })).toBeVisible();
		await expect.element(screen.getByRole('rowheader', { name: 'ada@example.test' })).toBeVisible();
		await expect.element(screen.getByRole('cell', { name: 'Member' })).toBeVisible();
		// A header can be read and not shown: this one is for a column of buttons.
		expect(screen.getByRole('columnheader', { name: 'Actions' }).element()).toBeTruthy();
	});

	it('has a frame that is a named region, reachable with the keyboard', async () => {
		const screen = await render(TableHost);
		const region = screen.getByRole('region', { name: 'Invitations' });
		await expect.element(region).toHaveAttribute('tabindex', '0');
	});

	it('puts what a cell shows in the hands of the screen', async () => {
		const screen = await render(TableHost);
		await expect
			.element(screen.getByRole('button', { name: 'Revoke mia@example.test' }))
			.toBeVisible();
	});

	it('shows its empty state in place of the table when there are no rows', async () => {
		const screen = await render(TableHost, { rows: [] });
		await expect.element(screen.getByRole('heading', { name: 'No invitations yet' })).toBeVisible();
		expect(screen.getByRole('table').elements()).toHaveLength(0);
	});

	it('shows an outline of rows while it loads, says so once, and is busy', async () => {
		const screen = await render(TableHost, { rows: [], loading: true, skeletonRows: 3 });
		const table = screen.getByRole('table', { name: 'Invitations' });
		await expect.element(table).toHaveAttribute('aria-busy', 'true');
		expect(screen.container.querySelectorAll('tbody tr')).toHaveLength(3);
		expect(screen.container.querySelectorAll('tbody .skeleton')).toHaveLength(9);
		await expect.element(screen.getByRole('status')).toHaveTextContent('Loading');
		// The outline is not an empty table and not the empty state.
		expect(screen.getByRole('heading', { name: 'No invitations yet' }).elements()).toHaveLength(0);
		// Its rows are not read out as if they were data.
		for (const row of screen.container.querySelectorAll('tbody tr')) {
			expect(row.getAttribute('aria-hidden')).toBe('true');
		}
	});

	it('swaps the outline for the rows when they arrive', async () => {
		const screen = await render(TableHost, { loading: true });
		expect(screen.getByRole('rowheader').elements()).toHaveLength(0);
		await screen.rerender({ loading: false });
		await expect.element(screen.getByRole('rowheader', { name: 'ada@example.test' })).toBeVisible();
		expect(screen.container.querySelectorAll('.skeleton')).toHaveLength(0);
		expect(screen.getByRole('status').elements()).toHaveLength(0);
	});

	it('asks to be sorted by the header, and says by which column and which way', async () => {
		const onsort = vi.fn();
		const screen = await render(TableHost, {
			sort: { column: 'role', direction: 'ascending' },
			onsort
		});
		await expect
			.element(screen.getByRole('columnheader', { name: 'Role' }))
			.toHaveAttribute('aria-sort', 'ascending');
		await expect
			.element(screen.getByRole('columnheader', { name: 'Address' }))
			.toHaveAttribute('aria-sort', 'none');
		// A column that cannot be sorted does not say anything about it.
		expect(
			screen.getByRole('columnheader', { name: 'Actions' }).element().hasAttribute('aria-sort')
		).toBe(false);
		await screen.getByRole('button', { name: 'Address' }).click();
		expect(onsort).toHaveBeenCalledExactlyOnceWith('email');
	});

	it('sorts from the keyboard', async () => {
		const onsort = vi.fn();
		const screen = await render(TableHost, { onsort });
		(screen.getByRole('button', { name: 'Role' }).element() as HTMLElement).focus();
		const { userEvent } = await import('vitest/browser');
		await userEvent.keyboard('{Enter}');
		expect(onsort).toHaveBeenCalledWith('role');
	});

	it('has more room in the comfortable density than in the dense one', async () => {
		const comfortable = await render(TableHost, { density: 'comfortable' });
		const dense = await render(TableHost, { density: 'dense' });
		const height = (screen: typeof comfortable) =>
			screen.container.querySelector('tbody tr')!.getBoundingClientRect().height;
		expect(height(comfortable)).toBeGreaterThan(height(dense));
	});

	it('scrolls sideways inside its frame when it is wider than the screen, and says so', async () => {
		await page.viewport(360, 740);
		const screen = await render(TableHost, { minWidth: '40rem', frameWidth: '320px' });
		const frame = screen.getByRole('region', { name: 'Invitations' }).element();
		await vi.waitFor(() => expect(frame.scrollWidth).toBeGreaterThan(frame.clientWidth));
		await expect.element(screen.getByText('Swipe sideways for more columns')).toBeVisible();
		// The page itself does not scroll sideways because of it.
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
			document.documentElement.clientWidth
		);
	});

	it('does not mention scrolling when everything fits', async () => {
		const screen = await render(TableHost, { frameWidth: '900px' });
		await vi.waitFor(() => expect(screen.container.querySelector('table')).not.toBeNull());
		expect(screen.getByText('Swipe sideways for more columns').elements()).toHaveLength(0);
	});
});

describe('Pagination', () => {
	const labels = { first: 'First page', previous: 'Previous page', next: 'Next page' };

	it('draws nothing when there is only one page', async () => {
		const screen = await render(Pagination, { label: 'Log pages', labels });
		expect(screen.getByRole('navigation').elements()).toHaveLength(0);
	});

	it('links to the pages that exist, and to no others', async () => {
		const screen = await render(Pagination, {
			label: 'Log pages',
			labels,
			first: '/audit',
			next: '/audit?cursor=abc'
		});
		await expect.element(screen.getByRole('navigation', { name: 'Log pages' })).toBeVisible();
		await expect
			.element(screen.getByRole('link', { name: 'Next page' }))
			.toHaveAttribute('href', '/audit?cursor=abc');
		await expect
			.element(screen.getByRole('link', { name: 'Next page' }))
			.toHaveAttribute('rel', 'next');
		await expect
			.element(screen.getByRole('link', { name: 'First page' }))
			.toHaveAttribute('href', '/audit');
		expect(screen.getByRole('link', { name: 'Previous page' }).elements()).toHaveLength(0);
	});

	it('marks the previous page for the browser', async () => {
		const screen = await render(Pagination, {
			label: 'Log pages',
			labels,
			previous: '/audit?cursor=a'
		});
		await expect
			.element(screen.getByRole('link', { name: 'Previous page' }))
			.toHaveAttribute('rel', 'prev');
	});
});

describe('SubNav', () => {
	it('is a navigation of links, and the open page says so', async () => {
		const screen = await render(SubNav, {
			label: 'Administration',
			items: [
				{ href: '/admin/invitations', label: 'Invitations', current: true },
				{ href: '/admin/audit', label: 'Audit log', icon: 'audit' }
			]
		});
		const nav = screen.getByRole('navigation', { name: 'Administration' });
		await expect.element(nav).toBeVisible();
		await expect
			.element(screen.getByRole('link', { name: 'Invitations' }))
			.toHaveAttribute('aria-current', 'page');
		expect(
			screen.getByRole('link', { name: 'Audit log' }).element().hasAttribute('aria-current')
		).toBe(false);
		await expect
			.element(screen.getByRole('link', { name: 'Audit log' }))
			.toHaveAttribute('href', '/admin/audit');
	});

	it('puts no list in the page: the list items of a page are its own', async () => {
		const screen = await render(SubNav, {
			label: 'Settings',
			items: [
				{ href: '/a', label: 'A', current: true },
				{ href: '/b', label: 'B' }
			]
		});
		expect(screen.getByRole('listitem').elements()).toHaveLength(0);
		expect(screen.getByRole('list').elements()).toHaveLength(0);
		expect(screen.getByRole('link').elements()).toHaveLength(2);
	});

	it.each([
		['dense', 40, 44],
		['regular', 48, 56]
	] as const)(
		'has targets of the %s size: between %d and %d px high',
		async (size, least, most) => {
			const screen = await render(SubNav, {
				label: 'Administration',
				size,
				items: [{ href: '/a', label: 'A', current: true }]
			});
			const box = screen.getByRole('link', { name: 'A' }).element().getBoundingClientRect();
			expect(box.height).toBeGreaterThanOrEqual(least);
			expect(box.height).toBeLessThan(most);
		}
	);

	it('is regular unless it is told to be dense, so that a phone has targets of 44 px', async () => {
		const screen = await render(SubNav, {
			label: 'Settings',
			items: [{ href: '/a', label: 'A', current: true }]
		});
		const box = screen.getByRole('link', { name: 'A' }).element().getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(44);
	});
});
