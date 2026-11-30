<script lang="ts">
	import { deserialize, enhance, type SubmitFunction } from '$app/forms';
	import { reconcileFacts, type FactName, type ModelFacts, type RawFacts } from '@teach/llm/facts';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Alert from '#lib/components/Alert.svelte';
	import Checkbox from '#lib/components/Checkbox.svelte';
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
	import type {
		DiscoveryOutcome,
		PresetPreview,
		SlotTestOutcome
	} from '#lib/server/admin/slots.ts';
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
		{ id: 'model', header: m.admin_slots_col_model() },
		{ id: 'facts', header: m.admin_slots_col_facts(), collapse: true },
		{ id: 'price', header: m.admin_slots_col_price(), collapse: true },
		{ id: 'actions', header: m.admin_col_actions(), headerHidden: true, collapse: true }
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

	const flagNames = ['vision', 'tools', 'structuredOutput', 'embeddings'] as const;
	const emptyTyped = {
		contextWindow: '',
		maxOutput: '',
		vision: '',
		tools: '',
		structuredOutput: '',
		embeddings: '',
		inputPerMTok: '',
		outputPerMTok: ''
	};

	// What the dialog shows: the facts as the last lookup or the stored slot gave them, with their
	// sources, and what the fields hold now. A field that no longer matches is marked manual.
	let shown = $state<ModelFacts>({});
	let typed = $state({ ...emptyTyped });
	let modelName = $state('');
	let models = $state<string[]>([]);
	let discovering = $state(false);
	let discovery = $state<DiscoveryOutcome | 'failed' | null>(null);
	let discoverySeq = 0;

	function typedFacts(): RawFacts {
		const out: RawFacts = {};
		const whole = (value: string) => {
			const parsed = Number(value.trim().replace(',', '.'));
			return value.trim() !== '' && Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
		};
		const context = whole(typed.contextWindow);
		const output = whole(typed.maxOutput);
		if (context !== undefined) out.contextWindow = context;
		if (output !== undefined) out.maxOutput = output;
		for (const name of flagNames) {
			if (typed[name] === 'yes') out[name] = true;
			else if (typed[name] === 'no') out[name] = false;
		}
		const input = Number(typed.inputPerMTok.replace(',', '.'));
		const price = Number(typed.outputPerMTok.replace(',', '.'));
		if (typed.inputPerMTok.trim() !== '' && typed.outputPerMTok.trim() !== '') {
			if (Number.isFinite(input) && Number.isFinite(price))
				out.price = { inputPerMTok: input, outputPerMTok: price };
		}
		return out;
	}

	const current = $derived(reconcileFacts(shown, typedFacts()));

	const sourceLabel = {
		endpoint: () => m.admin_slots_source_endpoint(),
		'models.dev': () => m.admin_slots_source_models_dev(),
		manual: () => m.admin_slots_source_manual()
	};
	const sourceOf = (name: FactName): string | undefined => {
		const fact = current[name];
		return fact ? sourceLabel[fact.source]() : undefined;
	};

	function toTyped(
		facts: ModelFacts,
		price: { inputPerMTok: number; outputPerMTok: number } | null
	) {
		const flagText = (value: boolean | undefined) =>
			value === undefined ? '' : value ? 'yes' : 'no';
		const own = facts.price?.value ?? price;
		return {
			contextWindow: facts.contextWindow ? String(facts.contextWindow.value) : '',
			maxOutput: facts.maxOutput ? String(facts.maxOutput.value) : '',
			vision: flagText(facts.vision?.value),
			tools: flagText(facts.tools?.value),
			structuredOutput: flagText(facts.structuredOutput?.value),
			embeddings: flagText(facts.embeddings?.value),
			inputPerMTok: own ? String(own.inputPerMTok) : '',
			outputPerMTok: own ? String(own.outputPerMTok) : ''
		};
	}

	const flagOptions = $derived([
		{ value: '', label: m.admin_slots_cap_unknown() },
		{ value: 'yes', label: m.admin_slots_cap_yes() },
		{ value: 'no', label: m.admin_slots_cap_no() }
	]);
	const reasoningOptions = $derived([
		{ value: '', label: m.admin_slots_reasoning_default() },
		{ value: 'none', label: m.admin_slots_reasoning_none() },
		{ value: 'low', label: m.admin_slots_reasoning_low() },
		{ value: 'medium', label: m.admin_slots_reasoning_medium() },
		{ value: 'high', label: m.admin_slots_reasoning_high() }
	]);
	const flagLabel = {
		vision: () => m.admin_slots_cap_vision(),
		tools: () => m.admin_slots_cap_tools(),
		structuredOutput: () => m.admin_slots_cap_structured(),
		embeddings: () => m.admin_slots_cap_embeddings()
	};

	/**
	 * Asks the server what the provider says of the model. Without a model it only lists the
	 * models. A stale answer (another provider chosen meanwhile) is dropped, and a failure of any
	 * kind is a line in the dialog: the form still saves.
	 */
	async function discover(withModel: boolean) {
		if (!providerId) return;
		const seq = ++discoverySeq;
		const asked = providerId;
		discovering = true;
		const body = new FormData();
		body.set('providerId', asked);
		body.set('model', withModel ? modelName.trim() : '');
		body.set('facts', JSON.stringify(current));
		try {
			const response = await fetch('?/discover', {
				method: 'POST',
				body,
				headers: { 'x-sveltekit-action': 'true' }
			});
			const result = deserialize(await response.text());
			if (seq !== discoverySeq || asked !== providerId) return;
			if (result.type === 'success' && result.data?.form === 'discover') {
				const outcome = result.data.outcome as DiscoveryOutcome;
				discovery = outcome;
				if (outcome.models.length > 0) models = outcome.models;
				if (withModel && modelName.trim() !== '') {
					shown = outcome.facts;
					typed = toTyped(outcome.facts, null);
				}
			} else {
				discovery = 'failed';
			}
		} catch {
			if (seq === discoverySeq) discovery = 'failed';
		} finally {
			if (seq === discoverySeq) discovering = false;
		}
	}

	const discoveryLines = $derived.by(() => {
		if (discovery === null) return [];
		if (discovery === 'failed') return [m.admin_slots_discover_failed()];
		const lines: string[] = [];
		if (discovery.endpoint.status === 'failed')
			lines.push(m.admin_slots_discover_endpoint_failed({ code: discovery.endpoint.code }));
		else if (modelName.trim() !== '' && !discovery.listed)
			lines.push(m.admin_slots_discover_not_listed());
		if (discovery.modelsDev.status === 'failed')
			lines.push(m.admin_slots_discover_modelsdev_failed({ code: discovery.modelsDev.code }));
		else if (discovery.modelsDev.status === 'no_match')
			lines.push(m.admin_slots_discover_no_match());
		return lines;
	});

	function edit(slot: Slot) {
		editing = { role: slot.role, slot: slot.set ? slot : null };
		providerId = slot.set ? slot.providerId : (data.providers[0]?.id ?? '');
		modelName = slot.set ? slot.model : '';
		shown = slot.set ? slot.facts : {};
		typed = slot.set ? toTyped(slot.facts, slot.price) : { ...emptyTyped };
		models = [];
		discovery = null;
		editOpen = true;
		void discover(modelName.trim() !== '');
	}

	function chooseProvider(value: string) {
		providerId = value;
		models = [];
		void discover(modelName.trim() !== '');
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
				if (result.data.form === 'apply') {
					presetOpen = false;
					const count = (result.data.applied as string[]).length;
					const missing = Number(result.data.withoutFacts ?? 0);
					notice = {
						tone: 'success',
						text:
							missing > 0
								? m.admin_slots_done_preset_no_data({ count, missing })
								: m.admin_slots_done_preset({ count })
					};
				} else if (result.data.form === 'test') {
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

	// The preset: a preview that changes nothing, then the roles that were ticked.
	const preset = $derived(data.presets[0]);
	const presetProviders = $derived(
		data.providers.filter((provider) => preset && provider.kind === preset.kind)
	);
	let presetOpen = $state(false);
	let presetProviderId = $state('');
	let preview = $state<PresetPreview | null>(null);
	let previewing = $state(false);
	let previewFailed = $state(false);
	let ticked = $state<Record<string, boolean>>({});

	async function loadPreview() {
		preview = null;
		previewFailed = false;
		if (!presetProviderId || !preset) return;
		const asked = presetProviderId;
		previewing = true;
		const body = new FormData();
		body.set('providerId', asked);
		body.set('preset', preset.id);
		try {
			const response = await fetch('?/preview', {
				method: 'POST',
				body,
				headers: { 'x-sveltekit-action': 'true' }
			});
			const result = deserialize(await response.text());
			if (asked !== presetProviderId) return;
			if (result.type === 'success' && result.data?.form === 'preview') {
				const loaded = result.data.preview as PresetPreview;
				preview = loaded;
				// Empty slots are ticked; a slot that is set is listed and is left alone unless ticked.
				ticked = Object.fromEntries(loaded.rows.map((row) => [row.role, row.state === 'empty']));
			} else {
				previewFailed = true;
			}
		} catch {
			previewFailed = true;
		} finally {
			previewing = false;
		}
	}

	function openPreset() {
		presetProviderId = presetProviders[0]?.id ?? '';
		presetOpen = true;
		void loadPreview();
	}

	const anyTicked = $derived(preview?.rows.some((row) => ticked[row.role]) ?? false);
	const presetColumns: TableColumn[] = $derived([
		{ id: 'role', header: m.admin_slots_col_role(), rowHeader: true },
		{ id: 'preset', header: m.admin_slots_preset_col_preset() }
	]);
	type PresetRow = PresetPreview['rows'][number];

	const number = (value: number | null) => (value === null ? '' : String(value));
</script>

<svelte:head>
	<title>{pageTitle(m.admin_slots_title())}</title>
</svelte:head>

<PageHeader size="heading" title={m.admin_slots_title()} />

<Notices {notice} reveal class="mt-4" />

{#if preset && presetProviders.length > 0}
	<div class="mt-4">
		<Button size="dense" variant="secondary" disabled={!hydrated.current} onclick={openPreset}>
			{m.admin_slots_preset()}
		</Button>
	</div>
{/if}

<section class="mt-6" aria-busy={busy}>
	<Table
		caption={m.admin_slots_caption()}
		{columns}
		rows={data.slots}
		rowKey={(row: Slot) => row.role}
		density="dense"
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
			{:else if column.id === 'facts'}
				{#if row.set}
					{[
						row.facts.contextWindow
							? m.admin_slots_facts_context({
									tokens: row.facts.contextWindow.value.toLocaleString(locale)
								})
							: null,
						row.facts.vision?.value ? m.admin_slots_cap_vision() : null,
						row.facts.tools?.value ? m.admin_slots_cap_tools() : null,
						row.facts.structuredOutput?.value ? m.admin_slots_cap_structured() : null,
						row.facts.embeddings?.value ? m.admin_slots_cap_embeddings() : null
					]
						.filter(Boolean)
						.join(' · ')}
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
				<Select
					name="providerId"
					size="dense"
					options={providerOptions}
					bind:value={providerId}
					onchange={chooseProvider}
				/>
			</Field>
			<Field label={m.admin_slots_col_model()}>
				<Input
					name="model"
					size="dense"
					required
					maxlength={200}
					autocomplete="off"
					spellcheck={false}
					suggestions={models}
					suggestionsLabel={m.admin_slots_discover_models()}
					bind:value={modelName}
					onchange={() => void discover(true)}
				/>
			</Field>
			<div>
				<Button
					type="button"
					variant="quiet"
					size="dense"
					loading={discovering}
					disabled={!hydrated.current || modelName.trim() === ''}
					onclick={() => void discover(true)}
				>
					{m.admin_slots_discover()}
				</Button>
			</div>
			{#each discoveryLines as line (line)}
				<Alert tone="warning">{line}</Alert>
			{/each}
			<Input type="hidden" name="facts" value={JSON.stringify(shown)} />
			<div class="grid gap-4 sm:grid-cols-2">
				<Field label={m.admin_slots_context_window()} hint={sourceOf('contextWindow')}>
					<Input
						name="contextWindow"
						inputmode="numeric"
						size="dense"
						maxlength={9}
						bind:value={typed.contextWindow}
					/>
				</Field>
				<Field label={m.admin_slots_max_output()} hint={sourceOf('maxOutput')}>
					<Input
						name="maxOutput"
						inputmode="numeric"
						size="dense"
						maxlength={9}
						bind:value={typed.maxOutput}
					/>
				</Field>
				{#each flagNames as name (name)}
					<Field label={flagLabel[name]()} hint={sourceOf(name)}>
						<Select {name} size="dense" options={flagOptions} bind:value={typed[name]} />
					</Field>
				{/each}
				<Field label={m.admin_slots_price_input()} hint={sourceOf('price')}>
					<Input
						name="inputPerMTok"
						inputmode="decimal"
						size="dense"
						maxlength={10}
						bind:value={typed.inputPerMTok}
					/>
				</Field>
				<Field label={m.admin_slots_price_output()} hint={sourceOf('price')}>
					<Input
						name="outputPerMTok"
						inputmode="decimal"
						size="dense"
						maxlength={10}
						bind:value={typed.outputPerMTok}
					/>
				</Field>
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
				<Field label={m.admin_slots_reasoning()}>
					<Select
						name="reasoningEffort"
						size="dense"
						options={reasoningOptions}
						value={editing.slot?.reasoningEffort ?? ''}
					/>
				</Field>
			</div>
		</form>
	{/if}
</Dialog>

<Dialog
	bind:open={presetOpen}
	title={m.admin_slots_preset_title()}
	confirmLabel={m.admin_slots_preset_confirm()}
	cancelLabel={m.admin_cancel()}
	confirmForm="apply-preset"
	size="dense"
	busy={busy || previewing}
>
	{#if preset}
		<form id="apply-preset" method="POST" action="?/apply" use:enhance={submit} class="grid gap-4">
			<Input type="hidden" name="preset" value={preset.id} />
			<Field label={m.admin_slots_preset_provider()}>
				<Select
					name="providerId"
					size="dense"
					options={presetProviders.map((provider) => ({
						value: provider.id,
						label: provider.label
					}))}
					bind:value={presetProviderId}
					onchange={() => void loadPreview()}
				/>
			</Field>
			<Alert tone="info">
				{preset.checked === 'docs'
					? m.admin_slots_preset_docs({ date: preset.version })
					: m.admin_slots_preset_unverified()}
			</Alert>
			{#if preview && preview.endpoint.status === 'failed'}
				<Alert tone="warning">
					{m.admin_slots_preset_list_failed({ code: preview.endpoint.code })}
				</Alert>
			{/if}
			{#if preview && !anyTicked}
				<Alert tone="info">{m.admin_slots_preset_nothing()}</Alert>
			{/if}
			{#if previewFailed}
				<Alert tone="error">{m.admin_slots_problem_failed()}</Alert>
			{/if}
			{#if preview}
				<Table
					caption={m.admin_slots_preset_caption()}
					columns={presetColumns}
					rows={preview.rows}
					rowKey={(row: PresetRow) => row.role}
					density="dense"
				>
					{#snippet cell(row: PresetRow, column: TableColumn)}
						{#if column.id === 'role'}
							<Checkbox
								size="dense"
								name="role"
								value={row.role}
								label={roleLabel[row.role]?.() ?? row.role}
								bind:checked={ticked[row.role]}
								disabled={row.state === 'same'}
							/>
						{:else}
							<span class="[overflow-wrap:anywhere]">{row.model}</span>
							{#if row.current && row.state !== 'same'}
								<span class="block [overflow-wrap:anywhere] text-ink-muted">
									{m.admin_slots_preset_now({
										model: row.current.providerLabel
											? `${row.current.model} (${row.current.providerLabel})`
											: row.current.model
									})}
								</span>
							{:else if row.state === 'same'}
								<span class="block text-ink-muted">{m.admin_slots_preset_same()}</span>
							{:else}
								<span class="block text-ink-muted">{m.admin_slots_preset_empty()}</span>
							{/if}
							{#if row.listed === false}
								<Chip tone="inconclusive">{m.admin_slots_preset_not_listed()}</Chip>
							{/if}
						{/if}
					{/snippet}
				</Table>
			{:else if previewing}
				<p aria-live="polite">{m.admin_slots_preset_loading()}</p>
			{/if}
		</form>
	{/if}
</Dialog>
