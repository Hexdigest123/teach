<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import { formatMoment } from '#lib/format.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, locales } from '#lib/paraglide/runtime.js';
	import type { Problem } from '#lib/server/admin/invitations.ts';
	import { tick } from 'svelte';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { INVITATION_VALID_DAYS, userRoles, type UserRole } from '@teach/core';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const hydrated = useHydrated();
	const locale = getLocale();

	const field =
		'min-h-10 w-full rounded-control border-2 border-line-strong bg-surface-raised px-3 text-ink';
	const days = INVITATION_VALID_DAYS;

	const roleLabel: Record<UserRole, () => string> = {
		admin: () => m.admin_role_admin(),
		member: () => m.admin_role_member()
	};
	const stateLabel = {
		pending: () => m.admin_state_pending(),
		accepted: () => m.admin_state_accepted(),
		expired: () => m.admin_state_expired(),
		revoked: () => m.admin_state_revoked()
	};
	const states = Object.keys(stateLabel) as (keyof typeof stateLabel)[];
	// Each language is named in itself, as in the language switch.
	const languageName: Record<string, string> = { de: 'Deutsch', en: 'English' };

	const problemText: Record<Problem, (email: string) => string> = {
		invalid_form: () => m.admin_problem_invalid_form(),
		invalid_email: () => m.admin_problem_invalid_email(),
		account_exists: (email) => m.admin_problem_account_exists({ email }),
		mail_failed: () => m.admin_problem_mail_failed(),
		not_found: () => m.admin_problem_not_found(),
		accepted: () => m.admin_problem_accepted(),
		revoked: () => m.admin_problem_revoked(),
		expired: () => m.admin_problem_expired()
	};
	const doneText = {
		create: (email: string) => m.admin_done_create({ email }),
		resend: (email: string) => m.admin_done_resend({ email }),
		revoke: (email: string) => m.admin_done_revoke({ email })
	};

	const done = $derived(form?.done ? form : null);
	const problem = $derived(form?.problem ? form : null);
	const filtered = $derived(data.filters.q !== '' || data.filters.state !== '');

	let creating = $state(false);
	let emailInput = $state<HTMLInputElement>();
	let banner = $state<HTMLDivElement>();

	// The message sits above the table; the action may have been taken far below it.
	$effect(() => {
		if (form) banner?.scrollIntoView({ block: 'nearest' });
	});

	const submitCreate: SubmitFunction = () => {
		creating = true;
		return async ({ update }) => {
			await update();
			creating = false;
		};
	};

	let dialog = $state<HTMLDialogElement>();
	let pending = $state<{ kind: 'resend' | 'revoke'; id: string; email: string } | null>(null);
	let confirming = $state(false);

	async function ask(kind: 'resend' | 'revoke', row: { id: string; email: string }) {
		pending = { kind, id: row.id, email: row.email };
		// The dialog picks its first control when it opens, so the controls come first.
		await tick();
		dialog?.showModal();
	}

	const submitConfirmation: SubmitFunction = () => {
		confirming = true;
		return async ({ update }) => {
			await update();
			confirming = false;
			dialog?.close();
		};
	};

	/** The query of a page of the table: the filters, and the page when it is not the first. */
	function pageQuery(cursor: string | null): string {
		const params = new SvelteURLSearchParams();
		if (data.filters.q !== '') params.set('q', data.filters.q);
		if (data.filters.state !== '') params.set('state', data.filters.state);
		if (cursor !== null) params.set('cursor', cursor);
		const query = params.toString();
		return query === '' ? '' : `?${query}`;
	}
</script>

<svelte:head>
	<title>{m.admin_invitations_title()} · teach</title>
</svelte:head>

<h1 class="text-heading">{m.admin_invitations_title()}</h1>
<p class="mt-2 max-w-prose text-ink-muted">{m.admin_invitations_intro({ days })}</p>

<div bind:this={banner} class="mt-4 scroll-mt-4">
	<div role="status" aria-live="polite">
		{#if done}
			<p
				class="rounded-control border-2 border-accent-deep bg-accent-tint px-4 py-3 font-medium text-accent-text"
			>
				{doneText[done.form](done.email)}
			</p>
		{/if}
	</div>
	{#if problem}
		<p
			role="alert"
			class="rounded-control border-2 border-danger-deep bg-danger-tint px-4 py-3 font-medium text-danger-text"
		>
			{problemText[problem.problem](problem.email ?? '')}
		</p>
	{/if}
</div>

<section aria-labelledby="invite-heading" class="mt-4">
	<Card>
		<h2 id="invite-heading" class="text-heading">{m.admin_invite_heading()}</h2>
		<form method="POST" action="?/create" use:enhance={submitCreate} class="mt-4 grid gap-4">
			<div class="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
				<label class="grid gap-1 font-medium">
					{m.admin_invite_email()}
					<input
						bind:this={emailInput}
						id="invite-email"
						name="email"
						type="email"
						required
						autocomplete="off"
						spellcheck="false"
						maxlength="254"
						value={form?.values?.email ?? ''}
						class={field}
					/>
				</label>
				<label class="grid gap-1 font-medium">
					{m.admin_invite_role()}
					<select name="role" value={form?.values?.role ?? 'member'} class={field}>
						{#each userRoles as role (role)}
							<option value={role}>{roleLabel[role]()}</option>
						{/each}
					</select>
				</label>
				<label class="grid gap-1 font-medium">
					{m.admin_invite_locale()}
					<select name="locale" value={form?.values?.locale ?? data.defaultLocale} class={field}>
						{#each locales as code (code)}
							<option value={code} lang={code}>{languageName[code]}</option>
						{/each}
					</select>
				</label>
			</div>
			<p class="max-w-prose text-caption text-ink-muted">{m.admin_invite_hint()}</p>
			<div>
				<Button type="submit" size="dense" disabled={creating}>
					{creating ? m.admin_invite_sending() : m.admin_invite_submit()}
				</Button>
			</div>
		</form>
	</Card>
</section>

<section class="mt-8" aria-busy={confirming}>
	<form
		method="GET"
		role="search"
		aria-label={m.admin_filter_heading()}
		class="flex flex-wrap items-end gap-3"
	>
		<label class="grid min-w-52 flex-1 gap-1 font-medium">
			{m.admin_filter_search()}
			<input name="q" type="search" value={data.filters.q} maxlength="254" class={field} />
		</label>
		<label class="grid gap-1 font-medium">
			{m.admin_filter_state()}
			<select name="state" value={data.filters.state} class={field}>
				<option value="">{m.admin_filter_all()}</option>
				{#each states as state (state)}
					<option value={state}>{stateLabel[state]()}</option>
				{/each}
			</select>
		</label>
		<Button type="submit" variant="secondary" size="dense">{m.admin_filter_apply()}</Button>
		{#if filtered}
			<a
				href={resolve('/admin/invitations')}
				class="inline-flex min-h-8 items-center px-2 font-bold text-accent-text underline"
			>
				{m.admin_filter_reset()}
			</a>
		{/if}
	</form>

	{#if data.invitations.length === 0}
		<div class="mt-4">
			<Card>
				<div class="flex flex-col items-center gap-2 py-6 text-center">
					<svg
						aria-hidden="true"
						viewBox="0 0 48 48"
						class="size-14 text-accent-text"
						fill="none"
						stroke="currentColor"
						stroke-width="2.5"
						stroke-linecap="round"
						stroke-linejoin="round"
					>
						<rect x="6" y="10" width="36" height="28" rx="6" />
						<path d="m8 15 16 12 16-12" />
					</svg>
					{#if filtered}
						<h2 class="text-heading">{m.admin_empty_filtered_title()}</h2>
						<p class="max-w-prose text-ink-muted">{m.admin_empty_filtered_text()}</p>
						<a
							href={resolve('/admin/invitations')}
							class="mt-2 inline-flex min-h-8 items-center font-bold text-accent-text underline"
						>
							{m.admin_empty_filtered_action()}
						</a>
					{:else}
						<h2 class="text-heading">{m.admin_empty_title()}</h2>
						<p class="max-w-prose text-ink-muted">{m.admin_empty_text()}</p>
						<div class="mt-2">
							<Button size="dense" disabled={!hydrated.current} onclick={() => emailInput?.focus()}>
								{m.admin_empty_action()}
							</Button>
						</div>
					{/if}
				</div>
			</Card>
		</div>
	{:else}
		<!-- A table that scrolls is reached with the keyboard through its container. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			role="region"
			aria-label={m.admin_invitations_caption()}
			tabindex="0"
			class="mt-4 overflow-x-auto rounded-card border-2 border-line bg-surface-raised"
		>
			<table class="w-full min-w-[48rem] border-collapse text-left text-caption">
				<caption class="sr-only">{m.admin_invitations_caption()}</caption>
				<thead class="bg-surface-sunken">
					<tr>
						{#each [m.admin_col_address(), m.admin_col_role(), m.admin_col_state(), m.admin_col_invited_by(), m.admin_col_created(), m.admin_col_expires(), m.admin_col_actions()] as heading (heading)}
							<th scope="col" class="px-3 py-2 font-bold whitespace-nowrap">{heading}</th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each data.invitations as row (row.id)}
						<tr class="border-t-2 border-line align-middle">
							<th scope="row" class="min-w-60 px-3 py-2 font-medium [overflow-wrap:anywhere]">
								{row.email}
							</th>
							<td class="px-3 py-2">{roleLabel[row.role]()}</td>
							<td class="px-3 py-2">
								<Chip tone={row.status === 'pending' ? 'accent' : 'neutral'}>
									{stateLabel[row.status]()}
								</Chip>
							</td>
							<td class="px-3 py-2">{row.invitedBy ?? m.admin_invited_by_system()}</td>
							<td class="px-3 py-2 whitespace-nowrap">
								<time datetime={row.createdAt}>
									{formatMoment(row.createdAt, locale, data.timeZone)}
								</time>
							</td>
							<td class="px-3 py-2 whitespace-nowrap">
								{#if row.status === 'pending' || row.status === 'expired'}
									<time datetime={row.expiresAt}>
										{formatMoment(row.expiresAt, locale, data.timeZone)}
									</time>
								{:else}
									<span aria-hidden="true">–</span>
								{/if}
							</td>
							<td class="px-3 py-1 whitespace-nowrap">
								{#if row.status === 'pending' || row.status === 'expired'}
									<Button
										variant="quiet"
										size="dense"
										disabled={!hydrated.current}
										aria-label={m.admin_resend_for({ email: row.email })}
										onclick={() => ask('resend', row)}
									>
										{m.admin_resend()}
									</Button>
									<Button
										variant="quiet"
										size="dense"
										disabled={!hydrated.current}
										aria-label={m.admin_revoke_for({ email: row.email })}
										onclick={() => ask('revoke', row)}
									>
										{m.admin_revoke()}
									</Button>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		{#if data.hasPrevious || data.nextCursor !== null}
			<!-- eslint-disable svelte/no-navigation-without-resolve -- resolve() takes no query: the path is resolved and the query appended -->
			<nav aria-label={m.admin_invitations_caption()} class="mt-3 flex flex-wrap gap-4">
				{#if data.hasPrevious}
					<a
						href={`${resolve('/admin/invitations')}${pageQuery(null)}`}
						class="inline-flex min-h-8 items-center font-bold text-accent-text underline"
					>
						{m.admin_page_first()}
					</a>
				{/if}
				{#if data.nextCursor !== null}
					<a
						href={`${resolve('/admin/invitations')}${pageQuery(data.nextCursor)}`}
						rel="next"
						class="inline-flex min-h-8 items-center font-bold text-accent-text underline"
					>
						{m.admin_page_next()}
					</a>
				{/if}
			</nav>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		{/if}
	{/if}
</section>

<dialog
	bind:this={dialog}
	aria-labelledby="confirm-title"
	onclose={() => (pending = null)}
	class="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-sheet border-2 border-line bg-surface-raised p-6 text-ink shadow-xl"
>
	{#if pending}
		<form
			method="POST"
			action={pending.kind === 'resend' ? '?/resend' : '?/revoke'}
			use:enhance={submitConfirmation}
			class="grid gap-4"
		>
			<input type="hidden" name="id" value={pending.id} />
			<h2 id="confirm-title" class="text-heading">
				{pending.kind === 'resend' ? m.admin_resend_title() : m.admin_revoke_title()}
			</h2>
			<p class="[overflow-wrap:anywhere]">
				{pending.kind === 'resend'
					? m.admin_resend_text({ email: pending.email, days })
					: m.admin_revoke_text({ email: pending.email })}
			</p>
			{#if pending.kind === 'resend'}
				<label class="grid gap-1 font-medium">
					{m.admin_invite_locale()}
					<select name="locale" value={data.defaultLocale} class={field}>
						{#each locales as code (code)}
							<option value={code} lang={code}>{languageName[code]}</option>
						{/each}
					</select>
				</label>
			{/if}
			<div class="flex flex-wrap justify-end gap-3">
				<Button variant="secondary" size="dense" autofocus onclick={() => dialog?.close()}>
					{m.admin_cancel()}
				</Button>
				<Button
					type="submit"
					variant={pending.kind === 'resend' ? 'primary' : 'danger'}
					size="dense"
					disabled={confirming}
				>
					{pending.kind === 'resend' ? m.admin_resend_confirm() : m.admin_revoke_confirm()}
				</Button>
			</div>
		</form>
	{/if}
</dialog>

<style>
	dialog::backdrop {
		background-color: color-mix(in srgb, var(--ink) 45%, transparent);
	}
</style>
