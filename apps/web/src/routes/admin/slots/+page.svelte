<script lang="ts">
	import { deserialize, enhance, type SubmitFunction } from '$app/forms';
	import { reconcileFacts, type FactName, type ModelFacts, type RawFacts } from '@teach/llm/facts';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Alert from '#lib/components/Alert.svelte';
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
	import type { DiscoveryOutcome, SlotTestOutcome } from '#lib/server/admin/slots.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Slot = PageProps['data']['slots'][number];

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
		{ id: 'role', header: m.admin_slots_col_role(), rowHeader: true, nowrap: true },
		{ id: 'model', header: m.admin_slots_col_model() },
		{ id: 'facts', header: m.admin_slots_col_facts(), collapse: true },
		{ id: 'price', header: m.admin_slots_col_price(), collapse: true },
		{ id: 'actions', header: m.admin_col_actions(), headerHidden: true, collapse: true }
	]);

	const problemText: Partial<Record<Problem, () => string>> = {
		invalid_form: () => m.admin_slots_problem_invalid_form(),
		not_found: () => m.admin_slots_problem_not_found(),
		provider_unavailable: () => m.admin_slots_problem_provider_unavailable()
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
	let editing = $state<Slot | null>(null);
	let provider = $state('');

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
		if (!provider || !editing) return;
		const seq = ++discoverySeq;
		const asked = provider;
		discovering = true;
		const body = new FormData();
		body.set('role', editing.role);
		body.set('provider', asked);
		body.set('model', withModel ? modelName.trim() : '');
		body.set('facts', JSON.stringify(current));
		try {
			const response = await fetch('?/discover', {
				method: 'POST',
				body,
				headers: { 'x-sveltekit-action': 'true' }
			});
			const result = deserialize(await response.text());
			if (seq !== discoverySeq || asked !== provider) return;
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
		editing = slot;
		provider = slot.provider;
		modelName = slot.model;
		shown = slot.facts;
		typed = toTyped(slot.facts, slot.price);
		models = [];
		discovery = null;
		editOpen = true;
		void discover(modelName.trim() !== '');
	}

	function chooseProvider(value: string) {
		provider = value;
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

<div class="mt-4 flex flex-wrap gap-x-8 gap-y-2">
	<dl class="flex flex-wrap gap-x-8 gap-y-2" aria-label={m.admin_slots_keys_label()}>
		<div class="flex items-center gap-2">
			<dt>{m.admin_slots_key_mistral()}</dt>
			<dd>
				<Chip tone={data.keys.mistral ? 'correct' : 'danger'}>
					{data.keys.mistral ? m.admin_slots_key_set() : m.admin_slots_key_not_set()}
				</Chip>
			</dd>
		</div>
		<div class="flex items-center gap-2">
			<dt>{m.admin_slots_key_anthropic()}</dt>
			<dd>
				<Chip tone={data.keys.anthropic ? 'correct' : 'neutral'}>
					{data.keys.anthropic ? m.admin_slots_key_set() : m.admin_slots_key_optional()}
				</Chip>
			</dd>
		</div>
	</dl>
	<dl class="flex flex-wrap gap-x-8 gap-y-2">
		<div class="flex items-center gap-2">
			<dt>{m.admin_slots_background_label()}</dt>
			<dd>
				<Chip tone="neutral">
					{data.backgroundMode === 'batch'
						? m.admin_slots_background_batch()
						: m.admin_slots_background_live()}
				</Chip>
			</dd>
		</div>
	</dl>
</div>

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
				<span class="whitespace-nowrap">{row.model}</span>
				<span class="block text-ink-muted">{row.providerLabel}</span>
				{#if row.source === 'default'}
					<Chip>{m.admin_slots_default()}</Chip>
				{:else if row.source === 'fallback' && row.stored}
					<Chip tone="inconclusive">{m.admin_slots_default()}</Chip>
					<span class="block [overflow-wrap:anywhere] text-ink-muted">
						{m.admin_slots_fallback({
							provider: row.stored.providerLabel,
							model: row.stored.model
						})}
					</span>
				{/if}
			{:else if column.id === 'facts'}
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
			{:else if column.id === 'price'}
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
			{:else}
				<Button
					variant="quiet"
					size="dense"
					disabled={!hydrated.current}
					aria-label={m.admin_slots_edit_for({ role: roleLabel[row.role]?.() ?? row.role })}
					onclick={() => edit(row)}
				>
					{m.admin_slots_edit()}
				</Button>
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
				{#if row.stored}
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
					name="provider"
					size="dense"
					options={editing.providers}
					bind:value={provider}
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
						value={number(editing.temperature)}
					/>
				</Field>
				<Field label={m.admin_slots_max_tokens()}>
					<Input
						name="maxTokens"
						inputmode="numeric"
						size="dense"
						maxlength={7}
						value={number(editing.maxTokens)}
					/>
				</Field>
				<Field label={m.admin_slots_reasoning()}>
					<Select
						name="reasoningEffort"
						size="dense"
						options={reasoningOptions}
						value={editing.reasoningEffort ?? ''}
					/>
				</Field>
			</div>
		</form>
	{/if}
</Dialog>
