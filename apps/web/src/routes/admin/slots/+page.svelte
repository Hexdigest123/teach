<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Select from '#lib/components/Select.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { Notice, TableColumn } from '#lib/components/types.ts';
	import { formatCost } from '#lib/format-money.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { Problem } from '#lib/server/admin/llm-shared.ts';
	import type { SlotTestOutcome } from '#lib/server/admin/slots.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Slot = PageProps['data']['slots'][number];
	type SetSlot = Extract<Slot, { set: true }>;

	const hydrated = useHydrated();
	const locale = getLocale();

	const roleLabel: Record<string, () => string> = {
		author: () => m.admin_slots_role_author(),
		validator: () => m.admin_slots_role_validator(),
		tutor: () => m.admin_slots_role_tutor(),
		explainer: () => m.admin_slots_role_explainer(),
		grader: () => m.admin_slots_role_grader(),
		vision: () => m.admin_slots_role_vision(),
		formaliser: () => m.admin_slots_role_formaliser(),
		embed: () => m.admin_slots_role_embed()
	};

	const columns: TableColumn[] = $derived([
		{ id: 'role', header: m.admin_slots_col_role(), rowHeader: true },
		{ id: 'model', header: m.admin_slots_col_model(), minWidth: '12rem' },
		{ id: 'price', header: m.admin_slots_col_price(), collapse: true },
		{ id: 'actions', header: m.admin_col_actions(), headerHidden: true }
	]);

	const providerOptions = $derived(
		data.providers.map((provider) => ({
			value: provider.id,
			label: provider.enabled
				? provider.label
				: m.admin_slots_provider_disabled({ label: provider.label })
		}))
	);

	const problemText: Partial<Record<Problem, () => string>> = {
		invalid_form: () => m.admin_slots_problem_invalid_form(),
		not_found: () => m.admin_slots_problem_not_found()
	};

	function outcomeText(role: string, outcome: SlotTestOutcome): string {
		const name = roleLabel[role]?.() ?? role;
		if (outcome.ok) {
			return m.admin_slots_test_ok({
				role: name,
				model: outcome.model,
				latency: outcome.latencyMs,
				cost: formatCost(outcome.costMicroUsd, locale)
			});
		}
		switch (outcome.reason) {
			case 'budget_reached':
				return m.admin_slots_test_budget({
					role: name,
					scope: scopeLabel(outcome.scope ?? ''),
					spent: formatCost(outcome.spentMicroUsd ?? 0, locale),
					limit: formatCost(outcome.limitMicroUsd ?? 0, locale)
				});
			case 'slot_unconfigured':
				return m.admin_slots_test_unconfigured({ role: name });
			case 'provider_disabled':
				return m.admin_slots_test_disabled({ role: name });
			case 'slot_misconfigured':
				return m.admin_slots_test_misconfigured({ role: name });
			case 'invalid_output':
				return m.admin_slots_test_invalid_output({ role: name });
			case 'provider_error':
				return m.admin_slots_test_provider_error({ role: name, code: outcome.code ?? 'unknown' });
			default:
				return m.admin_slots_test_failed({ role: name });
		}
	}

	function scopeLabel(scope: string): string {
		return scope === 'user'
			? m.admin_budgets_scope_user()
			: scope === 'course'
				? m.admin_budgets_scope_course()
				: m.admin_budgets_scope_instance();
	}

	let notice = $state<Notice | null>(null);
	let busy = $state(false);
	let testing = $state<string | null>(null);

	let editOpen = $state(false);
	let editing = $state<{ role: string; slot: SetSlot | null } | null>(null);
	let providerId = $state('');

	function edit(slot: Slot) {
		editing = { role: slot.role, slot: slot.set ? slot : null };
		providerId = slot.set ? slot.providerId : (data.providers[0]?.id ?? '');
		editOpen = true;
	}

	const submit: SubmitFunction = () => {
		busy = true;
		return async ({ result, update }) => {
			busy = false;
			testing = null;
			if (result.type === 'success' && result.data?.done === true) {
				editOpen = false;
				await update({ reset: false });
				const role = String(result.data.role ?? '');
				if (result.data.form === 'test') {
					const outcome = result.data.outcome as SlotTestOutcome;
					notice = { tone: outcome.ok ? 'success' : 'error', text: outcomeText(role, outcome) };
				} else {
					notice = {
						tone: 'success',
						text:
							result.data.form === 'save'
								? m.admin_slots_done_save({ role: roleLabel[role]?.() ?? role })
								: m.admin_slots_done_clear({ role: roleLabel[role]?.() ?? role })
					};
				}
			} else if (result.type === 'failure') {
				await update({ reset: false });
				const problem = result.data?.problem as Problem | undefined;
				notice = {
					tone: 'error',
					text: (problem && problemText[problem]?.()) ?? m.admin_slots_problem_failed()
				};
			} else {
				await update();
				notice = { tone: 'error', text: m.admin_slots_problem_failed() };
			}
		};
	};

	const number = (value: number | null) => (value === null ? '' : String(value));
</script>

<svelte:head>
	<title>{pageTitle(m.admin_slots_title())}</title>
</svelte:head>

<PageHeader size="heading" title={m.admin_slots_title()} />

<Notices {notice} reveal class="mt-4" />

<section class="mt-6" aria-busy={busy}>
	<Table
		caption={m.admin_slots_caption()}
		{columns}
		rows={data.slots}
		rowKey={(row: Slot) => row.role}
		density="dense"
		minWidth="34rem"
	>
		{#snippet cell(row: Slot, column: TableColumn)}
			{#if column.id === 'role'}
				<span class="font-medium">{roleLabel[row.role]?.() ?? row.role}</span>
			{:else if column.id === 'model'}
				{#if row.set}
					<span class="[overflow-wrap:anywhere]">{row.model}</span>
					<span class="block text-ink-muted">
						{row.providerLabel ?? m.admin_slots_provider_gone()}
					</span>
				{:else}
					<Chip>{m.admin_slots_not_set()}</Chip>
				{/if}
			{:else if column.id === 'price'}
				{#if row.set}
					{#if row.priced}
						{row.price
							? m.admin_slots_price_own({
									input: row.price.inputPerMTok,
									output: row.price.outputPerMTok
								})
							: m.admin_slots_price_table()}
					{:else}
						<Chip tone="inconclusive">{m.admin_slots_unpriced()}</Chip>
					{/if}
				{/if}
			{:else}
				<Button
					variant="quiet"
					size="dense"
					disabled={!hydrated.current || data.providers.length === 0}
					aria-label={m.admin_slots_edit_for({ role: roleLabel[row.role]?.() ?? row.role })}
					onclick={() => edit(row)}
				>
					{m.admin_slots_edit()}
				</Button>
				{#if row.set}
					<form method="POST" action="?/test" use:enhance={submit} class="inline">
						<Input type="hidden" name="role" value={row.role} />
						<Button
							type="submit"
							variant="quiet"
							size="dense"
							loading={busy && testing === row.role}
							disabled={!hydrated.current}
							aria-label={m.admin_slots_test_for({ role: roleLabel[row.role]?.() ?? row.role })}
							onclick={() => (testing = row.role)}
						>
							{m.admin_slots_test()}
						</Button>
					</form>
					<form method="POST" action="?/clear" use:enhance={submit} class="inline">
						<Input type="hidden" name="role" value={row.role} />
						<Button
							type="submit"
							variant="quiet"
							size="dense"
							disabled={!hydrated.current}
							aria-label={m.admin_slots_clear_for({ role: roleLabel[row.role]?.() ?? row.role })}
						>
							{m.admin_slots_clear()}
						</Button>
					</form>
				{/if}
			{/if}
		{/snippet}
		{#snippet empty()}
			<EmptyState icon="settings" headingLevel={3} compact title={m.admin_slots_empty_title()} />
		{/snippet}
	</Table>
</section>

<Dialog
	bind:open={editOpen}
	title={m.admin_slots_edit_title({ role: roleLabel[editing?.role ?? '']?.() ?? '' })}
	confirmLabel={m.admin_slots_save()}
	cancelLabel={m.admin_cancel()}
	confirmForm="edit-slot"
	initialFocus="content"
	size="dense"
	{busy}
	onclose={() => (editing = null)}
>
	{#if editing}
		<form id="edit-slot" method="POST" action="?/save" use:enhance={submit} class="grid gap-4">
			<Input type="hidden" name="role" value={editing.role} />
			<Field label={m.admin_slots_col_provider()}>
				<Select name="providerId" size="dense" options={providerOptions} bind:value={providerId} />
			</Field>
			<Field label={m.admin_slots_col_model()}>
				<Input
					name="model"
					size="dense"
					required
					maxlength={200}
					autocomplete="off"
					spellcheck={false}
					value={editing.slot?.model ?? ''}
				/>
			</Field>
			<div class="grid gap-4 sm:grid-cols-2">
				<Field label={m.admin_slots_temperature()}>
					<Input
						name="temperature"
						inputmode="decimal"
						size="dense"
						maxlength={6}
						value={number(editing.slot?.temperature ?? null)}
					/>
				</Field>
				<Field label={m.admin_slots_max_tokens()}>
					<Input
						name="maxTokens"
						inputmode="numeric"
						size="dense"
						maxlength={7}
						value={number(editing.slot?.maxTokens ?? null)}
					/>
				</Field>
				<Field label={m.admin_slots_price_input()}>
					<Input
						name="inputPerMTok"
						inputmode="decimal"
						size="dense"
						maxlength={10}
						value={number(editing.slot?.price?.inputPerMTok ?? null)}
					/>
				</Field>
				<Field label={m.admin_slots_price_output()}>
					<Input
						name="outputPerMTok"
						inputmode="decimal"
						size="dense"
						maxlength={10}
						value={number(editing.slot?.price?.outputPerMTok ?? null)}
					/>
				</Field>
			</div>
		</form>
	{/if}
</Dialog>
