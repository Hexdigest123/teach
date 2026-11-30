<script lang="ts">
	import { pageInMemory } from '../../table-memory.ts';
	import { finishView, readTableState } from '../../table-query.ts';
	import DataTable from '../DataTable.svelte';
	import EmptyState from '../EmptyState.svelte';
	import type { DataColumn, DataFilter } from '../types.ts';

	interface Person {
		id: string;
		name: string;
		role: 'admin' | 'member';
		joined: string;
	}

	interface Props {
		/** The query of the address, as the server would read it. */
		query?: string;
		count?: number;
		loading?: boolean;
		error?: boolean;
		/** The width of the box the table sits in. */
		width?: string;
	}

	let { query = '', count = 30, loading = false, error = false, width = '900px' }: Props = $props();

	const everyone: Person[] = Array.from({ length: 30 }, (_, index) => ({
		id: `p${index}`,
		name: `Person ${String(index).padStart(2, '0')}`,
		role: index % 5 === 0 ? 'admin' : 'member',
		joined: `2026-01-${String(index + 1).padStart(2, '0')}`
	}));

	const spec = {
		sorts: ['name', 'joined'],
		defaultSort: { column: 'joined', direction: 'desc' },
		pageSizes: [10, 25],
		defaultPageSize: 10,
		filters: {
			role: (value: string) => (value === 'admin' || value === 'member' ? value : undefined)
		}
	} as const;

	const state = $derived(readTableState(new URLSearchParams(query), spec));
	const found = $derived(
		pageInMemory(
			everyone.slice(0, count),
			{
				name: { searchText: (row) => row.name, sortValue: (row) => row.name },
				joined: { sortValue: (row) => row.joined }
			},
			{
				q: state.q,
				sort: state.view.sort,
				page: state.page,
				pageSize: state.pageSize,
				filters: state.filters.role ? [(row) => row.role === state.filters.role] : []
			}
		)
	);
	const table = $derived(finishView(state, found.total, found.page));

	const columns: DataColumn<Person>[] = [
		{ id: 'name', header: 'Name', rowHeader: true, sortable: true },
		{ id: 'role', header: 'Role', collapse: true, value: (row) => row.role },
		{ id: 'joined', header: 'Joined', sortable: true, firstDirection: 'desc', collapse: true },
		{ id: 'actions', header: 'Actions', headerHidden: true }
	];
	const filters: DataFilter[] = [
		{
			id: 'role',
			label: 'Role',
			options: [
				{ value: '', label: 'All' },
				{ value: 'admin', label: 'Admin' },
				{ value: 'member', label: 'Member' }
			]
		}
	];
</script>

<div style:width>
	<DataTable
		caption="People"
		path="/people"
		{table}
		{columns}
		rows={found.items}
		rowKey={(row: Person) => row.id}
		searchLabel="Search people"
		{filters}
		{loading}
		{error}
		expandLabel={(row: Person) => `Details of ${row.name}`}
	>
		{#snippet cell(row: Person, column: DataColumn<Person>)}
			{#if column.id === 'name'}
				{row.name}
			{:else if column.id === 'joined'}
				{row.joined}
			{:else}
				<span>Row action</span>
			{/if}
		{/snippet}
		{#snippet expanded(row: Person)}
			<p>Joined on {row.joined}, as {row.role}.</p>
		{/snippet}
		{#snippet empty()}
			<EmptyState title="Nobody here yet" text="Add the first person." />
		{/snippet}
	</DataTable>
</div>
