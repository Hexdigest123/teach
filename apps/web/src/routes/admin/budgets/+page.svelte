<script lang="ts">
	import { enhance } from '$app/forms';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Select from '#lib/components/Select.svelte';
	import StepUpDialog from '#lib/components/StepUpDialog.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { Notice, TableColumn } from '#lib/components/types.ts';
	import { formatCost, percentOf } from '#lib/format-money.ts';
	import { formatMoment } from '#lib/format.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { Problem } from '#lib/server/admin/llm-shared.ts';
	import { submitWithStepUp, type StepUpAsker } from '#lib/step-up-submit.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	type Budget = PageProps['data']['budgets'][number];
	type Refusal = PageProps['data']['refusals'][number];

	const hydrated = useHydrated();
	const locale = getLocale();

	const scopeLabel = {
		instance: () => m.admin_budgets_scope_instance(),
		course: () => m.admin_budgets_scope_course(),
		user: () => m.admin_budgets_scope_user()
	};
	const scopeOptions = $derived(
		(Object.keys(scopeLabel) as (keyof typeof scopeLabel)[]).map((scope) => ({
			value: scope,
			label: scopeLabel[scope]()
		}))
	);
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

	const budgetColumns: TableColumn[] = $derived([
		{ id: 'scope', header: m.admin_budgets_col_scope(), rowHeader: true, minWidth: '10rem' },
		{ id: 'limit', header: m.admin_budgets_col_limit(), nowrap: true },
		{ id: 'spent', header: m.admin_budgets_col_spent(), nowrap: true },
		{ id: 'actions', header: m.admin_col_actions(), headerHidden: true, collapse: true }
	]);
	const refusalColumns: TableColumn[] = $derived([
		{ id: 'time', header: m.admin_budgets_col_time(), nowrap: true, rowHeader: true },
		{ id: 'why', header: m.admin_budgets_col_why(), minWidth: '14rem' },
		{ id: 'role', header: m.admin_budgets_col_role(), collapse: true }
	]);

	const problemText: Partial<Record<Problem, () => string>> = {
		invalid_form: () => m.admin_budgets_problem_invalid_form(),
		unknown_target: () => m.admin_budgets_problem_unknown_target(),
		not_found: () => m.admin_budgets_problem_not_found()
	};

	/** The sentence that says why a call was refused: whose limit, how much, how much is spent. */
	function why(refusal: Refusal): string {
		const scope = refusal.scope === null ? '' : scopeLabel[refusal.scope]();
		if (
			refusal.scope === null ||
			refusal.limitMicroUsd === null ||
			refusal.spentMicroUsd === null
		) {
			return m.admin_budgets_why_unknown({ scope });
		}
		const text = m.admin_budgets_why({
			scope,
			spent: formatCost(refusal.spentMicroUsd, locale),
			limit: formatCost(refusal.limitMicroUsd, locale)
		});
		return refusal.who ? `${text} ${m.admin_budgets_why_who({ who: refusal.who })}` : text;
	}

	const targetOf = (budget: Budget) =>
		budget.scope === 'instance'
			? m.admin_budgets_scope_instance()
			: (budget.name ?? budget.scopeId ?? '');

	let busy = $state(false);
	let stepUp = $state<StepUpAsker>();
	let notice = $state<Notice | null>(null);
	let removeOpen = $state(false);
	let removing = $state<Budget | null>(null);
	let scope = $state('instance');

	const values = $derived(
		(form as { values?: { scope: string; target: string; limit: string } } | null | undefined)
			?.values
	);
	$effect(() => {
		if (values?.scope) scope = values.scope;
	});

	const submit = submitWithStepUp({
		asker: () => stepUp,
		busy: (value) => (busy = value),
		after: async ({ result, update }) => {
			if (result.type === 'success' && result.data?.done === true) {
				removeOpen = false;
				await update({ reset: true });
				const name = scopeLabel[result.data.scope as keyof typeof scopeLabel]?.() ?? '';
				notice = {
					tone: 'success',
					text:
						result.data.form === 'set'
							? m.admin_budgets_done_set({ scope: name })
							: m.admin_budgets_done_remove({ scope: name })
				};
			} else if (result.type === 'failure') {
				await update({ reset: false });
				const problem = result.data?.problem as Problem | undefined;
				notice = {
					tone: 'error',
					text: (problem && problemText[problem]?.()) ?? m.admin_budgets_problem_failed()
				};
			} else {
				await update();
				notice = { tone: 'error', text: m.admin_budgets_problem_failed() };
			}
		}
	});

	function remove(budget: Budget) {
		removing = budget;
		removeOpen = true;
	}

	const month = $derived(
		new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
			new Date(data.month.from)
		)
	);
</script>

<svelte:head>
	<title>{pageTitle(m.admin_budgets_title())}</title>
</svelte:head>

<StepUpDialog bind:this={stepUp} email={data.stepUp.email} hasPasskey={data.stepUp.hasPasskey} />

<PageHeader size="heading" title={m.admin_budgets_title()} />

<Notices {notice} reveal class="mt-4" />

<section aria-labelledby="set-budget-heading" class="mt-6">
	<Card>
		<h2 id="set-budget-heading" class="text-heading">{m.admin_budgets_set_heading()}</h2>
		<form method="POST" action="?/set" use:enhance={submit} class="mt-4 grid gap-4">
			<div class="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)]">
				<Field label={m.admin_budgets_col_scope()}>
					<Select name="scope" size="dense" options={scopeOptions} bind:value={scope} />
				</Field>
				<Field
					label={scope === 'user' ? m.admin_budgets_target_user() : m.admin_budgets_target_course()}
				>
					<Input
						name="target"
						size="dense"
						maxlength={254}
						autocomplete="off"
						spellcheck={false}
						disabled={scope === 'instance'}
						required={scope !== 'instance'}
						value={values?.target ?? ''}
					/>
				</Field>
				<Field label={m.admin_budgets_limit_usd()}>
					<Input
						name="limit"
						size="dense"
						required
						inputmode="decimal"
						maxlength={16}
						autocomplete="off"
						value={values?.limit ?? ''}
					/>
				</Field>
			</div>
			<div>
				<Button type="submit" size="dense" loading={busy} disabled={!hydrated.current}>
					{m.admin_budgets_set_submit()}
				</Button>
			</div>
		</form>
	</Card>
</section>

<section class="mt-8" aria-busy={busy} aria-labelledby="budgets-heading">
	<h2 id="budgets-heading" class="text-heading">{m.admin_budgets_list_heading({ month })}</h2>
	<div class="mt-3">
		<Table
			caption={m.admin_budgets_caption()}
			columns={budgetColumns}
			rows={data.budgets}
			rowKey={(row: Budget) => row.id}
			density="dense"
			minWidth="34rem"
		>
			{#snippet cell(row: Budget, column: TableColumn)}
				{#if column.id === 'scope'}
					<span class="font-medium [overflow-wrap:anywhere]">{targetOf(row)}</span>
					{#if row.scope !== 'instance'}
						<span class="block text-ink-muted">{scopeLabel[row.scope]()}</span>
					{/if}
				{:else if column.id === 'limit'}
					<span class="tabular-nums">{formatCost(row.limitMicroUsd, locale)}</span>
				{:else if column.id === 'spent'}
					{@const percent = percentOf(row.spentMicroUsd, row.limitMicroUsd)}
					<span class="tabular-nums">{formatCost(row.spentMicroUsd, locale)}</span>
					{#if percent >= 100}
						<Chip tone="incorrect" icon="error">{m.admin_budgets_reached()}</Chip>
					{:else}
						<span class="text-ink-muted tabular-nums">{percent} %</span>
					{/if}
				{:else}
					<Button
						variant="quiet"
						size="dense"
						disabled={!hydrated.current}
						aria-label={m.admin_budgets_remove_for({ target: targetOf(row) })}
						onclick={() => remove(row)}
					>
						{m.admin_budgets_remove()}
					</Button>
				{/if}
			{/snippet}
			{#snippet empty()}
				<EmptyState
					icon="empty"
					headingLevel={3}
					compact
					title={m.admin_budgets_empty_title()}
					text={m.admin_budgets_empty_text()}
				/>
			{/snippet}
		</Table>
	</div>
</section>

<section class="mt-8" aria-labelledby="refusals-heading">
	<h2 id="refusals-heading" class="text-heading">{m.admin_budgets_refusals_heading()}</h2>
	<div class="mt-3">
		<Table
			caption={m.admin_budgets_refusals_caption()}
			columns={refusalColumns}
			rows={data.refusals}
			rowKey={(row: Refusal) => row.id}
			density="dense"
			minWidth="34rem"
		>
			{#snippet cell(row: Refusal, column: TableColumn)}
				{#if column.id === 'time'}
					<time datetime={row.at} class="tabular-nums">
						{formatMoment(row.at, locale, data.timeZone, 'second')}
					</time>
				{:else if column.id === 'why'}
					{why(row)}
				{:else}
					{roleLabel[row.role]?.() ?? row.role}
				{/if}
			{/snippet}
			{#snippet empty()}
				<EmptyState
					icon="check"
					headingLevel={3}
					compact
					title={m.admin_budgets_refusals_empty()}
				/>
			{/snippet}
		</Table>
	</div>
</section>

<Dialog
	bind:open={removeOpen}
	tone="destructive"
	title={m.admin_budgets_remove_title()}
	confirmLabel={m.admin_budgets_remove()}
	cancelLabel={m.admin_cancel()}
	confirmForm="remove-budget"
	size="dense"
	{busy}
	onclose={() => (removing = null)}
>
	{#if removing}
		<form
			id="remove-budget"
			method="POST"
			action="?/remove"
			use:enhance={submit}
			class="grid gap-4"
		>
			<Input type="hidden" name="id" value={removing.id} />
			<p>{m.admin_budgets_remove_text({ target: targetOf(removing) })}</p>
		</form>
	{/if}
</Dialog>
