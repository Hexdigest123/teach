<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Input from '#lib/components/Input.svelte';
	import ItemList from '#lib/components/ItemList.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import type { Notice } from '#lib/components/types.ts';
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

	const others = $derived(data.sessions.filter((session) => !session.current));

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
	<Card>
		<h2 id="sessions-heading" class="text-heading">{m.settings_sessions_title()}</h2>
		<p class="mt-2 max-w-prose text-ink-muted">{m.settings_sessions_intro()}</p>

		<Notices bind:this={notices} {notice} focusable class="mt-4" />

		<ItemList
			label={m.settings_sessions_list_label()}
			items={data.sessions}
			itemKey={(session: Session) => session.id}
			class="mt-6"
		>
			{#snippet details(session: Session)}
				{@const device = session.device ?? m.settings_sessions_device_unknown()}
				{@const network = networkLabel(session.network)}
				<div class="flex flex-wrap items-center gap-2">
					<p class="font-bold [overflow-wrap:anywhere]">{device}</p>
					{#if session.current}
						<Chip tone="accent">{m.settings_sessions_current()}</Chip>
					{/if}
				</div>
				<p class="text-caption text-ink-muted">
					{m.settings_sessions_started({
						when: formatMoment(session.createdAt, locale, data.timeZone)
					})}
				</p>
				<p class="text-caption text-ink-muted">
					{m.settings_sessions_active({
						day: formatDay(session.lastActive, locale, data.timeZone)
					})}
				</p>
				{#if network !== null}
					<p class="text-caption text-ink-muted">{network}</p>
				{/if}
			{/snippet}
			{#snippet actions(session: Session)}
				{#if session.current}
					<!-- Ending the session of this browser is signing out. -->
					<form method="POST" action={resolve('/sign-out')}>
						<Button type="submit" variant="secondary">
							{m.settings_sessions_sign_out()}
						</Button>
					</form>
				{:else}
					<form method="POST" action="?/end" use:enhance={submitEnd}>
						<Input type="hidden" name="id" value={session.id} />
						<Button
							type="submit"
							variant="secondary"
							disabled={ending === session.id}
							aria-label={m.settings_sessions_end_for({
								device: session.device ?? m.settings_sessions_device_unknown()
							})}
						>
							{m.settings_sessions_end()}
						</Button>
					</form>
				{/if}
			{/snippet}
		</ItemList>
		<p class="mt-3 text-caption text-ink-muted">{m.settings_sessions_active_help()}</p>

		{#if others.length === 0}
			<EmptyState
				compact
				headingLevel={3}
				title={m.settings_sessions_only_title()}
				text={m.settings_sessions_only_text()}
				class="mt-4"
			/>
		{:else}
			<div class="mt-4">
				<Button
					variant="secondary"
					disabled={!hydrated.current}
					onclick={() => (othersOpen = true)}
				>
					{m.settings_sessions_others()}
				</Button>
			</div>
		{/if}
	</Card>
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
