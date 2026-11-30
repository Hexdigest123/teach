<script lang="ts">
	import { enhance } from '$app/forms';
	import { untrack } from 'svelte';
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Checkbox from '#lib/components/Checkbox.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Select from '#lib/components/Select.svelte';
	import StepUpDialog from '#lib/components/StepUpDialog.svelte';
	import Switch from '#lib/components/Switch.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { Notice, TableColumn } from '#lib/components/types.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { Problem } from '#lib/server/admin/llm-shared.ts';
	import { submitWithStepUp, type StepUpAsker } from '#lib/step-up-submit.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	type Provider = PageProps['data']['providers'][number];

	const hydrated = useHydrated();

	const kindLabel = {
		mistral: () => m.admin_providers_kind_mistral(),
		anthropic: () => m.admin_providers_kind_anthropic(),
		openai_compatible: () => m.admin_providers_kind_openai_compatible()
	};
	const kindOptions = $derived(
		(Object.keys(kindLabel) as (keyof typeof kindLabel)[]).map((kind) => ({
			value: kind,
			label: kindLabel[kind]()
		}))
	);

	const columns: TableColumn[] = $derived([
		{ id: 'label', header: m.admin_providers_col_label(), rowHeader: true },
		{ id: 'kind', header: m.admin_providers_col_kind(), collapse: true },
		{ id: 'key', header: m.admin_providers_col_key(), collapse: true },
		{ id: 'state', header: m.admin_providers_col_state() },
		{ id: 'actions', header: m.admin_col_actions(), headerHidden: true, collapse: true }
	]);

	const problemText: Record<Problem, () => string> = {
		invalid_form: () => m.admin_providers_problem_invalid_form(),
		not_found: () => m.admin_providers_problem_not_found(),
		label_taken: () => m.admin_providers_problem_label_taken(),
		provider_in_use: () => m.admin_providers_problem_in_use(),
		no_master_key: () => m.admin_providers_problem_no_master_key(),
		key_unreadable: () => m.admin_providers_problem_key_unreadable(),
		base_url_private: () => m.admin_providers_problem_private(),
		not_failed: () => m.admin_problem_not_found(),
		unknown_target: () => m.admin_providers_problem_invalid_form(),
		failed: () => m.admin_providers_problem_failed()
	};

	let busy = $state(false);
	let stepUp = $state<StepUpAsker>();
	let notice = $state<Notice | null>(null);

	// The create form shows what was typed again after a refusal, never the key.
	const values = $derived(
		(form as { values?: { kind: string; label: string; baseUrl: string } } | null | undefined)
			?.values
	);
	let kind = $state('mistral');
	$effect(() => {
		if (values?.kind) kind = values.kind;
	});

	// A kind with a hosted default fills its address, which stays editable. An address that was
	// typed is left alone when the kind changes.
	const defaultFor = (key: string): string =>
		(data.defaultBaseUrls as Record<string, string | undefined>)[key] ?? '';
	let baseUrl = $state(defaultFor('mistral'));
	let filled = defaultFor('mistral');
	$effect(() => {
		const next = defaultFor(kind);
		untrack(() => {
			if (baseUrl === '' || baseUrl === filled) baseUrl = next;
			filled = next;
		});
	});
	$effect(() => {
		if (values?.baseUrl !== undefined) baseUrl = values.baseUrl;
	});

	const submit = submitWithStepUp({
		asker: () => stepUp,
		busy: (value) => (busy = value),
		after: async ({ result, update }) => {
			if (result.type === 'success' && result.data?.done === true) {
				editOpen = false;
				removeOpen = false;
				await update({ reset: true });
				baseUrl = defaultFor(kind);
				filled = baseUrl;
				const label = String(result.data.label ?? '');
				notice = {
					tone: 'success',
					text:
						result.data.form === 'create'
							? m.admin_providers_done_create({ label })
							: result.data.form === 'update'
								? m.admin_providers_done_update({ label })
								: result.data.form === 'delete'
									? m.admin_providers_done_delete({ label })
									: m.admin_providers_done_rotate({ count: Number(result.data.rotated ?? 0) })
				};
			} else if (result.type === 'failure') {
				const problem = (result.data?.problem as Problem | undefined) ?? 'failed';
				await update({ reset: false });
				notice = { tone: 'error', text: problemText[problem]() };
			} else {
				await update();
				notice = { tone: 'error', text: m.admin_providers_problem_failed() };
			}
		}
	});

	let editOpen = $state(false);
	let editing = $state<Provider | null>(null);
	let editEnabled = $state(true);
	let removeOpen = $state(false);
	let removing = $state<Provider | null>(null);

	function edit(provider: Provider) {
		editing = provider;
		editEnabled = provider.enabled;
		editOpen = true;
	}

	function remove(provider: Provider) {
		removing = provider;
		removeOpen = true;
	}

	const keyShown = (provider: Provider) =>
		provider.keyReadable
			? provider.keyEnd === ''
				? m.admin_providers_key_set()
				: m.admin_providers_key_end({ end: provider.keyEnd })
			: m.admin_providers_key_unreadable();
</script>

<svelte:head>
	<title>{pageTitle(m.admin_providers_title())}</title>
</svelte:head>

<StepUpDialog bind:this={stepUp} email={data.stepUp.email} hasPasskey={data.stepUp.hasPasskey} />

<PageHeader size="heading" title={m.admin_providers_title()} />

<Notices {notice} reveal class="mt-4" />

{#if data.masterKey === 'missing'}
	<Alert tone="warning" class="mt-4">{m.admin_providers_master_key_missing()}</Alert>
{:else if data.masterKey === 'invalid'}
	<Alert tone="error" class="mt-4">{m.admin_providers_master_key_invalid()}</Alert>
{/if}

{#if data.outdatedKeys > 0}
	<Alert tone="info" class="mt-4">
		<div class="flex flex-wrap items-center justify-between gap-3">
			<span>{m.admin_providers_rotate_text({ count: data.outdatedKeys })}</span>
			<form method="POST" action="?/rotate" use:enhance={submit}>
				<Button type="submit" size="dense" variant="secondary" loading={busy}>
					{m.admin_providers_rotate()}
				</Button>
			</form>
		</div>
	</Alert>
{/if}

<section aria-labelledby="add-provider-heading" class="mt-6">
	<Card>
		<h2 id="add-provider-heading" class="text-heading">{m.admin_providers_add_heading()}</h2>
		<form method="POST" action="?/create" use:enhance={submit} class="mt-4 grid gap-4">
			<div class="grid gap-4 sm:grid-cols-2">
				<Field label={m.admin_providers_col_kind()}>
					<Select name="kind" size="dense" options={kindOptions} bind:value={kind} />
				</Field>
				<Field label={m.admin_providers_col_label()}>
					<Input
						name="label"
						size="dense"
						required
						maxlength={80}
						autocomplete="off"
						value={values?.label ?? ''}
					/>
				</Field>
				<Field label={m.admin_providers_base_url()}>
					<Input
						name="baseUrl"
						type="url"
						size="dense"
						required={kind === 'openai_compatible'}
						maxlength={300}
						autocomplete="off"
						spellcheck={false}
						placeholder="https://"
						bind:value={baseUrl}
					/>
				</Field>
				<Field label={m.admin_providers_api_key()}>
					<Input
						name="apiKey"
						type="password"
						size="dense"
						required
						maxlength={600}
						autocomplete="off"
						spellcheck={false}
					/>
				</Field>
			</div>
			<Checkbox name="allowPrivate" size="dense" label={m.admin_providers_allow_private()} />
			<div>
				<Button type="submit" size="dense" loading={busy} disabled={!hydrated.current}>
					{m.admin_providers_add_submit()}
				</Button>
			</div>
		</form>
	</Card>
</section>

<section class="mt-8" aria-busy={busy}>
	<Table
		caption={m.admin_providers_caption()}
		{columns}
		rows={data.providers}
		rowKey={(row: Provider) => row.id}
		density="dense"
	>
		{#snippet cell(row: Provider, column: TableColumn)}
			{#if column.id === 'label'}
				<span class="font-medium">{row.label}</span>
				{#if row.baseUrl}
					<span class="block [overflow-wrap:anywhere] text-ink-muted">{row.baseUrl}</span>
				{/if}
			{:else if column.id === 'kind'}
				{kindLabel[row.kind]()}
			{:else if column.id === 'key'}
				<span class="tabular-nums">{keyShown(row)}</span>
				<span class="block text-ink-muted">
					{m.admin_providers_key_version({ version: row.keyVersion })}
				</span>
			{:else if column.id === 'state'}
				<Chip tone={row.enabled ? 'accent' : 'neutral'}>
					{row.enabled ? m.admin_providers_enabled() : m.admin_providers_disabled()}
				</Chip>
			{:else}
				<Button
					variant="quiet"
					size="dense"
					disabled={!hydrated.current}
					aria-label={m.admin_providers_edit_for({ label: row.label })}
					onclick={() => edit(row)}
				>
					{m.admin_providers_edit()}
				</Button>
				<Button
					variant="quiet"
					size="dense"
					disabled={!hydrated.current}
					aria-label={m.admin_providers_delete_for({ label: row.label })}
					onclick={() => remove(row)}
				>
					{m.admin_providers_delete()}
				</Button>
			{/if}
		{/snippet}
		{#snippet empty()}
			<EmptyState
				icon="key"
				headingLevel={3}
				compact
				title={m.admin_providers_empty_title()}
				text={m.admin_providers_empty_text()}
			/>
		{/snippet}
	</Table>
</section>

<Dialog
	bind:open={editOpen}
	title={m.admin_providers_edit_title()}
	confirmLabel={m.admin_providers_edit_confirm()}
	cancelLabel={m.admin_cancel()}
	confirmForm="edit-provider"
	initialFocus="content"
	size="dense"
	{busy}
	onclose={() => (editing = null)}
>
	{#if editing}
		<form
			id="edit-provider"
			method="POST"
			action="?/update"
			use:enhance={submit}
			class="grid gap-4"
		>
			<Input type="hidden" name="id" value={editing.id} />
			<Field label={m.admin_providers_col_label()}>
				<Input name="label" size="dense" required maxlength={80} value={editing.label} />
			</Field>
			<Field label={m.admin_providers_base_url()}>
				<Input
					name="baseUrl"
					type="url"
					size="dense"
					required={editing.kind === 'openai_compatible'}
					maxlength={300}
					spellcheck={false}
					value={editing.baseUrl ?? defaultFor(editing.kind)}
				/>
			</Field>
			<Field label={m.admin_providers_new_key()} hint={m.admin_providers_new_key_hint()}>
				<Input
					name="apiKey"
					type="password"
					size="dense"
					maxlength={600}
					autocomplete="off"
					spellcheck={false}
				/>
			</Field>
			<Checkbox name="allowPrivate" size="dense" label={m.admin_providers_allow_private()} />
			<Switch name="enabled" label={m.admin_providers_enabled()} bind:checked={editEnabled} />
		</form>
	{/if}
</Dialog>

<Dialog
	bind:open={removeOpen}
	tone="destructive"
	title={m.admin_providers_delete_title()}
	confirmLabel={m.admin_providers_delete()}
	cancelLabel={m.admin_cancel()}
	confirmForm="delete-provider"
	size="dense"
	{busy}
	onclose={() => (removing = null)}
>
	{#if removing}
		<form
			id="delete-provider"
			method="POST"
			action="?/delete"
			use:enhance={submit}
			class="grid gap-4"
		>
			<Input type="hidden" name="id" value={removing.id} />
			<p>{m.admin_providers_delete_text({ label: removing.label })}</p>
		</form>
	{/if}
</Dialog>
