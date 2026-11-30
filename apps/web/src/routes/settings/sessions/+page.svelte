<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { tick } from 'svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import { formatDay, formatMoment } from '#lib/format.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { SessionProblem } from '#lib/server/settings/sessions.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const hydrated = useHydrated();
	const locale = getLocale();

	const dialogClass =
		'm-auto w-[min(34rem,calc(100vw-2rem))] rounded-sheet border-2 border-line bg-surface-raised p-6 text-ink shadow-xl';
	const infoClass =
		'rounded-control border-2 border-accent-deep bg-accent-tint px-4 py-3 font-medium text-accent-text';
	const errorClass =
		'rounded-control border-2 border-danger-deep bg-danger-tint px-4 py-3 font-medium text-danger-text';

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

	const others = $derived(data.sessions.filter((session) => !session.current));

	// What the last action did, from the answer of the server: it holds without JavaScript as well.
	const done = $derived(form?.done ? form : null);
	const problem = $derived(form?.problem ? form.problem : null);

	let noticeBox = $state<HTMLDivElement>();
	// What happened is announced there and takes the focus, because its row may be gone.
	$effect(() => {
		if (form) noticeBox?.focus();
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

	let othersDialog = $state<HTMLDialogElement>();
	let othersBusy = $state(false);
	async function askOthers() {
		othersDialog?.showModal();
		await tick();
	}
	const submitOthers: SubmitFunction = () => {
		othersBusy = true;
		return async ({ update }) => {
			await update({ reset: false });
			othersBusy = false;
			othersDialog?.close();
		};
	};
</script>

<svelte:head>
	<title>{m.settings_sessions_title()} · {m.settings_title()} · teach</title>
</svelte:head>

<section aria-labelledby="sessions-heading">
	<Card>
		<h2 id="sessions-heading" class="text-heading">{m.settings_sessions_title()}</h2>
		<p class="mt-2 max-w-prose text-ink-muted">{m.settings_sessions_intro()}</p>

		<div bind:this={noticeBox} tabindex="-1" class="my-4 scroll-mt-4 outline-offset-2">
			<div role="status" aria-live="polite">
				{#if done}
					<p class={infoClass}>
						{done.form === 'others'
							? m.settings_sessions_ended_others()
							: m.settings_sessions_ended()}
					</p>
				{/if}
			</div>
			{#if problem}
				<p role="alert" class={errorClass}>{problemText[problem]()}</p>
			{/if}
		</div>

		<ul aria-label={m.settings_sessions_list_label()} class="grid gap-3">
			{#each data.sessions as session (session.id)}
				{@const device = session.device ?? m.settings_sessions_device_unknown()}
				{@const network = networkLabel(session.network)}
				<li
					class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-card border-2 border-line p-4"
				>
					<div class="grid min-w-0 gap-1.5">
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
					</div>
					{#if session.current}
						<!-- Ending the session of this browser is signing out. -->
						<form method="POST" action={resolve('/sign-out')}>
							<Button type="submit" variant="secondary">
								{m.settings_sessions_sign_out()}
							</Button>
						</form>
					{:else}
						<form method="POST" action="?/end" use:enhance={submitEnd}>
							<input type="hidden" name="id" value={session.id} />
							<Button
								type="submit"
								variant="secondary"
								disabled={ending === session.id}
								aria-label={m.settings_sessions_end_for({ device })}
							>
								{m.settings_sessions_end()}
							</Button>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
		<p class="mt-3 text-caption text-ink-muted">{m.settings_sessions_active_help()}</p>

		{#if others.length === 0}
			<div
				class="mt-4 flex flex-col items-center gap-1 rounded-card border-2 border-line px-4 py-5 text-center"
			>
				<h3 class="text-heading">{m.settings_sessions_only_title()}</h3>
				<p class="max-w-prose text-ink-muted">{m.settings_sessions_only_text()}</p>
			</div>
		{:else}
			<div class="mt-4">
				<Button variant="secondary" disabled={!hydrated.current} onclick={askOthers}>
					{m.settings_sessions_others()}
				</Button>
			</div>
		{/if}
	</Card>
</section>

<dialog bind:this={othersDialog} aria-labelledby="others-title" class={dialogClass}>
	<form method="POST" action="?/others" use:enhance={submitOthers} class="grid gap-4">
		<h2 id="others-title" class="text-heading">{m.settings_sessions_others_title()}</h2>
		<p>{m.settings_sessions_others_text()}</p>
		<div class="flex flex-wrap justify-end gap-3">
			<Button variant="secondary" autofocus onclick={() => othersDialog?.close()}>
				{m.settings_cancel()}
			</Button>
			<Button type="submit" variant="danger" disabled={othersBusy}>
				{m.settings_sessions_others_confirm()}
			</Button>
		</div>
	</form>
</dialog>

<style>
	dialog::backdrop {
		background-color: color-mix(in srgb, var(--ink) 45%, transparent);
	}
</style>
