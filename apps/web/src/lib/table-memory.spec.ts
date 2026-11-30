import { describe, expect, it } from 'vitest';
import { pageInMemory, type MemoryColumn } from './table-memory.ts';

interface Row {
	name: string | null;
	age: number;
	city: string;
}

const rows: Row[] = [
	{ name: 'Ada', age: 36, city: 'London' },
	{ name: 'ben', age: 29, city: 'Berlin' },
	{ name: null, age: 41, city: 'Paris' },
	{ name: 'Cleo', age: 29, city: 'Bern' },
	{ name: 'Dora', age: 52, city: 'Berlin' }
];

const columns: Record<string, MemoryColumn<Row>> = {
	name: { searchText: (row) => row.name, sortValue: (row) => row.name },
	age: { sortValue: (row) => row.age },
	city: { searchText: (row) => row.city }
};

const names = (page: { items: Row[] }) => page.items.map((row) => row.name);
const ask = (request: Partial<Parameters<typeof pageInMemory<Row>>[2]> = {}) =>
	pageInMemory(rows, columns, { q: '', sort: 'age', page: 1, pageSize: 10, ...request });

describe('a list in memory', () => {
	it('orders by a column in both directions, without regard to case, nothing first', () => {
		expect(names(ask({ sort: 'name' }))).toEqual([null, 'Ada', 'ben', 'Cleo', 'Dora']);
		expect(names(ask({ sort: '-name' }))).toEqual(['Dora', 'Cleo', 'ben', 'Ada', null]);
	});

	it('keeps rows that compare equal in the order they came', () => {
		expect(names(ask({ sort: 'age' }))).toEqual(['ben', 'Cleo', 'Ada', null, 'Dora']);
		expect(names(ask({ sort: '-age' }))).toEqual(['Dora', null, 'Ada', 'ben', 'Cleo']);
	});

	it('leaves the order alone for a column that cannot be ordered', () => {
		expect(names(ask({ sort: 'city' }))).toEqual(names({ items: rows }));
		expect(names(ask({ sort: 'nothing' }))).toEqual(names({ items: rows }));
	});

	it('searches the searched columns, in any case, as plain text', () => {
		expect(names(ask({ q: 'BER' }))).toEqual(['ben', 'Cleo', 'Dora']);
		expect(ask({ q: 'ber' }).total).toBe(3);
		expect(ask({ q: 'Ada' }).total).toBe(1);
		expect(ask({ q: '.*' }).total).toBe(0);
		expect(ask({ q: '   ' }).total).toBe(5);
	});

	it('filters, together with the search', () => {
		const older = (row: Row) => row.age > 30;
		expect(ask({ filters: [older] }).total).toBe(3);
		expect(names(ask({ filters: [older], q: 'ber' }))).toEqual(['Dora']);
	});

	it('cuts pages, counts all rows and moves a page that is too far to the last', () => {
		const second = ask({ pageSize: 2, page: 2 });
		expect(names(second)).toEqual(['Ada', null]);
		expect(second.total).toBe(5);
		const far = ask({ pageSize: 2, page: 99 });
		expect(far.page).toBe(3);
		expect(names(far)).toEqual(['Dora']);
		expect(ask({ q: 'zzz' })).toEqual({ items: [], total: 0, page: 1 });
	});
});
