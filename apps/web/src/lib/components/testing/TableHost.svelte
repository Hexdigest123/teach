<script lang="ts">
	import EmptyState from '../EmptyState.svelte';
	import Table from '../Table.svelte';
	import type { TableColumn, TableSort } from '../types.ts';

	interface Person {
		email: string;
		role: string;
	}

	interface Props {
		rows?: Person[];
		loading?: boolean;
		withEmpty?: boolean;
		minWidth?: string;
		/** The width of the box the table sits in, to make it overflow. */
		frameWidth?: string;
		sort?: TableSort | null;
		onsort?: (column: string) => void;
		density?: 'comfortable' | 'dense';
		skeletonRows?: number;
	}

	let {
		rows = [
			{ email: 'ada@example.test', role: 'Admin' },
			{ email: 'mia@example.test', role: 'Member' }
		],
		loading = false,
		withEmpty = true,
		minWidth,
		frameWidth = '100%',
		sort = null,
		onsort,
		density = 'comfortable',
		skeletonRows
	}: Props = $props();

	const columns: TableColumn[] = [
		{ id: 'email', header: 'Address', rowHeader: true, sortable: true },
		{ id: 'role', header: 'Role', sortable: true },
		{ id: 'actions', header: 'Actions', headerHidden: true }
	];
</script>

<div style:width={frameWidth}>
	<Table
		caption="Invitations"
		{columns}
		{rows}
		rowKey={(row: Person) => row.email}
		{loading}
		loadingLabel="Loading"
		{minWidth}
		{sort}
		{onsort}
		{density}
		{skeletonRows}
		scrollHint="Swipe sideways for more columns"
	>
		{#snippet cell(row: Person, column: TableColumn)}
			{#if column.id === 'actions'}
				<button type="button">Revoke {row.email}</button>
			{:else}
				{row[column.id as 'email' | 'role']}
			{/if}
		{/snippet}
		{#snippet empty()}
			{#if withEmpty}
				<EmptyState title="No invitations yet" text="Invite someone to begin." />
			{/if}
		{/snippet}
	</Table>
</div>
