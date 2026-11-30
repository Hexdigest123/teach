import { parseSort, type SortDirection } from './table-query.ts';

/** How one column of a list that is held in memory is searched and ordered. */
export interface MemoryColumn<Row> {
	/** The text the search looks in; nothing when the column is not searched. */
	searchText?: (row: Row) => string | null | undefined;
	/** What the order compares: numbers and dates by value, text without regard to case. */
	sortValue?: (row: Row) => string | number | null | undefined;
}

export interface MemoryRequest<Row> {
	q: string;
	/** As in the address: `name` or `-name`. */
	sort: string;
	page: number;
	pageSize: number;
	/** Each filter keeps the rows it returns true for; a filter that is off is not in the list. */
	filters?: ((row: Row) => boolean)[];
}

export interface MemoryPage<Row> {
	items: Row[];
	total: number;
	page: number;
}

function compare(a: string | number | null | undefined, b: string | number | null | undefined) {
	// Nothing is first; it is the smallest value.
	if (a === null || a === undefined) return b === null || b === undefined ? 0 : -1;
	if (b === null || b === undefined) return 1;
	if (typeof a === 'number' && typeof b === 'number') return a - b;
	return String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true });
}

/**
 * Search, filter, order and page for a list that is already in memory, such as
 * the sessions of one person, which come from the session store and not from a
 * table. The same address means the same rows as for a list that is paged in
 * the database. The order is stable: rows that compare equal keep their place.
 */
export function pageInMemory<Row>(
	rows: readonly Row[],
	columns: Record<string, MemoryColumn<Row>>,
	request: MemoryRequest<Row>
): MemoryPage<Row> {
	const needle = request.q.trim().toLowerCase();
	let kept = rows.filter((row) => (request.filters ?? []).every((keep) => keep(row)));
	if (needle !== '') {
		kept = kept.filter((row) =>
			Object.values(columns).some((column) =>
				(column.searchText?.(row) ?? '').toLowerCase().includes(needle)
			)
		);
	}

	const { column, direction } = parseSort(request.sort);
	const sorter = columns[column]?.sortValue;
	if (sorter !== undefined) {
		const sign: Record<SortDirection, number> = { asc: 1, desc: -1 };
		kept = kept
			.map((row, index) => ({ row, index }))
			.sort((a, b) => sign[direction] * compare(sorter(a.row), sorter(b.row)) || a.index - b.index)
			.map(({ row }) => row);
	}

	const last = Math.max(1, Math.ceil(kept.length / request.pageSize));
	const page = Math.min(Math.max(request.page, 1), last);
	const start = (page - 1) * request.pageSize;
	return { items: kept.slice(start, start + request.pageSize), total: kept.length, page };
}
