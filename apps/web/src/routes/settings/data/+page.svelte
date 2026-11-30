<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import Select from '#lib/components/Select.svelte';
	import StepUpDialog from '#lib/components/StepUpDialog.svelte';
	import type { Notice } from '#lib/components/types.ts';
	import { formatBytes } from '#lib/courses/format-bytes.ts';
	import { formatMoment } from '#lib/format.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { DataProblem } from '#lib/server/account-data/account-data.ts';
	import { submitWithStepUp } from '#lib/step-up-submit.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const hydrated = useHydrated();
	const locale = getLocale();

	const problemText: Record<DataProblem, () => string> = {
		invalid_form: () => m.account_data_problem_failed(),
		confirmation: () => m.account_data_problem_confirmation(),
		blocked: () => m.account_data_problem_blocked(),
		not_found: () => m.account_data_problem_not_found(),
		failed: () => m.account_data_problem_failed()
	};
	const statusText = {
		queued: () => m.account_data_status_queued(),
		building: () => m.account_data_status_building(),
		ready: () => m.account_data_status_ready(),
		failed: () => m.account_data_status_failed()
	} as const;

	let notice = $state<Notice | null>(null);
	let notices = $state<{ focus: () => void }>();
	let stepUp = $state<{ confirm: () => Promise<boolean> }>();
	let busy = $state<string | null>(null);

	const problem = $derived(form && 'problem' in form ? (form.problem as DataProblem) : null);
	$effect(() => {
		if (problem) notice = { tone: 'error', text: problemText[problem]() };
	});

	const submit = (name: string, done: () => string | null) =>
		submitWithStepUp({
			asker: () => stepUp,
			busy: (on) => (busy = on ? name : null),
			after: async ({ result, update }) => {
				await update({ reset: false, invalidateAll: true });
				if (result.type === 'success') {
					const text = done();
					notice = text === null ? null : { tone: 'success', text };
					deleteOpen = false;
				} else if (result.type === 'failure') {
					deleteOpen = result.data?.form === 'delete' && result.data?.problem === 'confirmation';
				}
				notices?.focus();
			}
		});

	// While an archive is built the page asks again every few seconds.
	$effect(() => {
		if (!data.pending) return;
		const timer = setInterval(() => void invalidateAll(), 4000);
		return () => clearInterval(timer);
	});

	let deleteOpen = $state(false);
	let typed = $state('');
	$effect(() => {
		if (!deleteOpen) typed = '';
	});
</script>

<svelte:head>
	<title>{pageTitle(`${m.account_data_nav()} · ${m.settings_title()}`)}</title>
</svelte:head>

<StepUpDialog bind:this={stepUp} email={data.email} hasPasskey={data.hasPasskey} />

<div class="grid gap-6">
	<Notices bind:this={notices} {notice} focusable />

	<Card as="section" aria-labelledby="export-heading">
		<h2 id="export-heading" class="text-heading">{m.account_data_export_title()}</h2>
		<form
			method="POST"
			action="?/export"
			use:enhance={submit('export', () => m.account_data_export_requested())}
			class="mt-4"
		>
			<Button
				type="submit"
				icon="archive"
				disabled={!hydrated.current || data.pending}
				loading={busy === 'export'}
			>
				{m.account_data_export_request()}
			</Button>
		</form>

		<div class="mt-6">
			{#if data.exports.length === 0}
				<EmptyState compact headingLevel={3} title={m.account_data_export_empty()} />
			{:else}
				<ul class="grid gap-3" aria-label={m.account_data_export_list()}>
					{#each data.exports as entry (entry.id)}
						<li class="flex flex-wrap items-center gap-3">
							<time datetime={entry.createdAt}>
								{formatMoment(entry.createdAt, locale, data.timeZone)}
							</time>
							<Chip tone={entry.status === 'ready' ? 'course' : 'neutral'}>
								{statusText[entry.status]()}
							</Chip>
							{#if entry.status === 'ready' && entry.bytes !== null && entry.expiresAt !== null}
								<span>{formatBytes(entry.bytes, locale)}</span>
								<span>
									{m.account_data_export_until({
										date: formatMoment(entry.expiresAt, locale, data.timeZone)
									})}
								</span>
								<Button
									href={resolve('/settings/data/export/[id]', { id: entry.id })}
									variant="secondary"
									icon="download"
									data-sveltekit-reload
								>
									{m.account_data_export_download()}
								</Button>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</Card>

	<Card as="section" aria-labelledby="delete-heading">
		<h2 id="delete-heading" class="text-heading">{m.account_data_delete_title()}</h2>

		{#if data.blocking.length > 0}
			<div class="mt-4 grid gap-4">
				<p id="blocking-text">{m.account_data_blocked_text()}</p>
				<ul class="grid gap-4" aria-labelledby="blocking-text">
					{#each data.blocking as course (course.id)}
						<li>
							<form
								method="POST"
								action="?/handover"
								use:enhance={submit('handover', () => m.account_data_handover_done())}
								class="flex flex-wrap items-end gap-3"
							>
								<Input type="hidden" name="course" value={course.id} />
								<Field label={m.account_data_handover_to({ title: course.title })}>
									<Select
										name="member"
										options={course.members.map((member) => ({
											value: member.id,
											label: member.name
										}))}
										value={course.members[0]?.id ?? null}
									/>
								</Field>
								<Button
									type="submit"
									variant="secondary"
									disabled={!hydrated.current}
									loading={busy === 'handover'}
								>
									{m.account_data_handover()}
								</Button>
							</form>
						</li>
					{/each}
				</ul>
			</div>
		{/if}

		<div class="mt-4">
			<Button
				variant="danger"
				icon="trash"
				disabled={!hydrated.current || data.blocking.length > 0}
				onclick={() => (deleteOpen = true)}
			>
				{m.account_data_delete()}
			</Button>
		</div>
	</Card>
</div>

<Dialog
	bind:open={deleteOpen}
	tone="destructive"
	size="regular"
	title={m.account_data_delete_dialog_title()}
	confirmLabel={m.account_data_delete_confirm()}
	cancelLabel={m.settings_cancel()}
	confirmForm="delete-account"
	busy={busy === 'delete'}
>
	<form
		id="delete-account"
		method="POST"
		action="?/delete"
		use:enhance={submit('delete', () => null)}
		class="grid gap-4"
	>
		<p>{m.account_data_delete_dialog_text()}</p>
		<Field
			label={m.account_data_delete_email({ email: data.email })}
			error={problem === 'confirmation' ? m.account_data_problem_confirmation() : null}
		>
			<Input type="email" name="email" autocomplete="off" bind:value={typed} />
		</Field>
	</form>
</Dialog>
