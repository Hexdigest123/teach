<script lang="ts">
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { TableColumn } from '#lib/components/types.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Slot = {
		provider: string;
		region: string;
		host: string | null;
		role: string;
		model: string;
		data: readonly string[];
	};

	const rows = $derived<Slot[]>(
		data.providers.flatMap((provider) =>
			provider.slots.map((slot) => ({
				provider: provider.label,
				region: provider.region,
				host: provider.host,
				role: slot.role,
				model: slot.model,
				data: slot.data
			}))
		)
	);

	const columns: TableColumn[] = [
		{ id: 'provider', header: m.transparency_col_provider(), rowHeader: true },
		{ id: 'role', header: m.transparency_col_role() },
		{ id: 'model', header: m.transparency_col_model(), collapse: true },
		{ id: 'data', header: m.transparency_col_data() }
	];

	const roleName: Record<string, () => string> = {
		author: () => m.admin_slots_role_author(),
		validator: () => m.admin_slots_role_validator(),
		tutor: () => m.admin_slots_role_tutor(),
		explainer: () => m.admin_slots_role_explainer(),
		grader: () => m.admin_slots_role_grader(),
		vision: () => m.admin_slots_role_vision(),
		formaliser: () => m.admin_slots_role_formaliser(),
		embed: () => m.admin_slots_role_embed()
	};
	const dataName: Record<string, () => string> = {
		course_material: () => m.transparency_data_course_material(),
		answer_text: () => m.transparency_data_answer_text(),
		handwriting_photos: () => m.transparency_data_handwriting_photos()
	};
	const regionName: Record<string, () => string> = {
		eu: () => m.transparency_region_eu(),
		outside_eu: () => m.transparency_region_outside_eu(),
		unknown: () => m.transparency_region_unknown()
	};
</script>

<svelte:head>
	<title>{pageTitle(m.transparency_title())}</title>
</svelte:head>

<PageHeader title={m.transparency_title()} />

<div class="mt-6 grid gap-6">
	{#if data.none}
		<EmptyState title={m.transparency_none()} icon="shield" />
	{:else}
		<Alert tone={data.allInEu ? 'success' : 'warning'}>
			{data.allInEu ? m.transparency_all_eu() : m.transparency_not_eu()}
		</Alert>
		<section aria-label={m.transparency_caption()}>
			<Table
				caption={m.transparency_caption()}
				{columns}
				{rows}
				rowKey={(row: Slot) => `${row.provider}-${row.role}`}
				density="dense"
			>
				{#snippet cell(row: Slot, column: TableColumn)}
					{#if column.id === 'provider'}
						<span class="font-medium [overflow-wrap:anywhere]">{row.provider}</span>
						<span class="block text-ink-muted">
							{regionName[row.region]?.()}{row.host === null ? '' : ` · ${row.host}`}
						</span>
					{:else if column.id === 'role'}
						{roleName[row.role]?.() ?? row.role}
					{:else if column.id === 'model'}
						<span class="[overflow-wrap:anywhere]">{row.model}</span>
					{:else if column.id === 'data'}
						<ul class="flex flex-wrap gap-1">
							{#each row.data as kind (kind)}
								<li><Chip>{dataName[kind]?.() ?? kind}</Chip></li>
							{/each}
						</ul>
					{/if}
				{/snippet}
			</Table>
		</section>
	{/if}
	<Card>
		<ul class="grid gap-2">
			<li>{m.transparency_mail()}</li>
			<li>{m.transparency_no_identity()}</li>
		</ul>
	</Card>
</div>
