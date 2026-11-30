<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Input from '#lib/components/Input.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import type { DataColumn, DataFilter, Notice } from '#lib/components/types.ts';
	import { formatDay, formatMoment } from '#lib/format.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { SessionProblem } from '#lib/server/settings/sessions.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const hydrated = useHydrated();
	const locale = getLocale();

	const problemText: Record<SessionProblem, () => string> = {
		not_found: () => m.settings_sessions_problem_not_found(),
		invalid_form: () => m.settings_sessions_problem_failed(),
		failed: () => m.settings_sessions_problem_failed()
	};

	function networkLabel(network: PageProps['data']['sessions'][number]['network']): string | null {
		if (network === null) return null;
		return network.kind === 'local'
			? m.settings_sessions_network_local()
			: m.settings_sessions_network({ network: network.text });
	}

	type Session = PageProps['data']['sessions'][number];

	const path = resolve('/settings/sessions');
	const loading = $derived(navigating.to?.route.id === page.route.id);

	const filters = $derived<DataFilter[]>([
		{
			id: 'scope',
			label: m.settings_sessions_scope(),
			options: [
				{ value: '', label: m.settings_sessions_scope_all() },
				{ value: 'current', label: m.settings_sessions_scope_current() },
				{ value: 'others', label: m.settings_sessions_scope_others() }
			]
		}
	]);
	const columns = $derived<DataColumn<Session>[]>([
		{ id: 'device', header: m.settings_sessions_col_device(), rowHeader: true, sortable: true },
		{
			id: 'createdAt',
			header: m.settings_sessions_col_started(),
			sortable: true,
			firstDirection: 'desc',
			nowrap: true,
			collapse: true
		},
		{
			id: 'lastActive',
			header: m.settings_sessions_col_active(),
			sortable: true,
			firstDirection: 'desc',
			nowrap: true,
			collapse: true
		},
		{ id: 'network', header: m.settings_sessions_col_network(), collapse: true },
		{ id: 'actions', header: m.settings_sessions_col_actions(), headerHidden: true, nowrap: true }
	]);

	const deviceOf = (session: Session) => session.device ?? m.settings_sessions_device_unknown();

	// What the last action did, from the answer of the server: it holds without JavaScript as well.
	const done = $derived(form?.done ? form : null);
	const problem = $derived(form?.problem ? form.problem : null);
	const notice = $derived<Notice | null>(
		problem
			? { tone: 'error', text: problemText[problem]() }
			: done
				? {
						tone: 'info',
						text:
							done.form === 'others'
								? m.settings_sessions_ended_others()
								: m.settings_sessions_ended()
					}
				: null
	);

	let notices = $state<{ focus: () => void }>();
	// What happened is announced there and takes the focus, because its row may be gone.
	$effect(() => {
		if (form) notices?.focus();
	});

	let ending = $state<string | null>(null);
	const submitEnd: SubmitFunction = ({ formData }) => {
		const id = formData.get('id');
		ending = typeof id === 'string' ? id : null;
		return async ({ update }) => {
			await update({ reset: false });
			ending = null;
		};
	};

	let othersOpen = $state(false);
	let othersBusy = $state(false);
	const submitOthers: SubmitFunction = () => {
		othersBusy = true;
		return async ({ update }) => {
			await update({ reset: false });
			othersBusy = false;
			othersOpen = false;
		};
	};
</script>

<svelte:head>
	<title>{pageTitle(`${m.settings_sessions_title()} · ${m.settings_title()}`)}</title>
</svelte:head>

<section aria-labelledby="sessions-heading">
	<h2 id="sessions-heading" class="text-heading">{m.settings_sessions_title()}</h2>

	<Notices bind:this={notices} {notice} focusable class="mt-4" />

	<div class="mt-4">
		<DataTable
			caption={m.settings_sessions_caption()}
			{path}
			table={data.table}
			{columns}
			rows={data.sessions}
			rowKey={(session: Session) => session.id}
			searchLabel={m.settings_sessions_search()}
			{filters}
			{loading}
			verticalAlign="middle"
			expandLabel={(session: Session) =>
				m.settings_sessions_details_for({ device: deviceOf(session) })}
		>
			{#snippet cell(session: Session, column: DataColumn<Session>)}
				{#if column.id === 'device'}
					<span class="flex flex-wrap items-center gap-2">
						<span class="font-bold [overflow-wrap:anywhere]">{deviceOf(session)}</span>
						{#if session.current}
							<Chip tone="accent">{m.settings_sessions_current()}</Chip>
						{/if}
					</span>
				{:else if column.id === 'createdAt'}
					<time datetime={session.createdAt}>
						{formatMoment(session.createdAt, locale, data.timeZone)}
					</time>
				{:else if column.id === 'lastActive'}
					<time datetime={session.lastActive}>
						{formatDay(session.lastActive, locale, data.timeZone)}
					</time>
				{:else if column.id === 'network'}
					{networkLabel(session.network) ?? '–'}
				{:else if session.current}
					<!-- Ending the session of this browser is signing out. -->
					<form method="POST" action={resolve('/sign-out')}>
						<Button type="submit" variant="secondary" size="dense">
							{m.settings_sessions_sign_out()}
						</Button>
					</form>
				{:else}
					<form method="POST" action="?/end" use:enhance={submitEnd}>
						<Input type="hidden" name="id" value={session.id} />
						<Button
							type="submit"
							variant="secondary"
							size="dense"
							disabled={ending === session.id}
							aria-label={m.settings_sessions_end_for({ device: deviceOf(session) })}
						>
							{m.settings_sessions_end()}
						</Button>
					</form>
				{/if}
			{/snippet}
			{#snippet actions()}
				{#if data.otherCount > 0}
					<Button
						variant="secondary"
						size="dense"
						disabled={!hydrated.current}
						onclick={() => (othersOpen = true)}
					>
						{m.settings_sessions_others()}
					</Button>
				{/if}
			{/snippet}
			{#snippet empty()}
				<EmptyState
					compact
					headingLevel={3}
					title={m.settings_sessions_only_title()}
					text={m.settings_sessions_only_text()}
				/>
			{/snippet}
		</DataTable>
	</div>

	{#if data.otherCount === 0 && data.sessions.length > 0}
		<EmptyState
			compact
			headingLevel={3}
			title={m.settings_sessions_only_title()}
			text={m.settings_sessions_only_text()}
			class="mt-4"
		/>
	{/if}
</section>

<Dialog
	bind:open={othersOpen}
	tone="destructive"
	size="regular"
	title={m.settings_sessions_others_title()}
	confirmLabel={m.settings_sessions_others_confirm()}
	cancelLabel={m.settings_cancel()}
	confirmForm="end-other-sessions"
	busy={othersBusy}
>
	<form id="end-other-sessions" method="POST" action="?/others" use:enhance={submitOthers}>
		<p>{m.settings_sessions_others_text()}</p>
	</form>
</Dialog>
