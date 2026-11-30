<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Link from '#lib/components/Link.svelte';
	import Pagination from '#lib/components/Pagination.svelte';
	import Select from '#lib/components/Select.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { TableColumn } from '#lib/components/types.ts';
	import { formatMoment } from '#lib/format.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, locales } from '#lib/paraglide/runtime.js';
	import type { Problem } from '#lib/server/admin/invitations.ts';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { INVITATION_VALID_DAYS, userRoles, type UserRole } from '@teach/core';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	type Invitation = PageProps['data']['invitations'][number];

	const hydrated = useHydrated();
	const locale = getLocale();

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

	const roleOptions = $derived(
		userRoles.map((role) => ({ value: role, label: roleLabel[role]() }))
	);
	const languageOptions = locales.map((code) => ({
		value: code,
		label: languageName[code] ?? code,
		lang: code
	}));
	const stateOptions = $derived([
		{ value: '', label: m.admin_filter_all() },
		...states.map((state) => ({ value: state, label: stateLabel[state]() }))
	]);

	const columns: TableColumn[] = $derived([
		{ id: 'address', header: m.admin_col_address(), rowHeader: true, minWidth: '15rem' },
		{ id: 'role', header: m.admin_col_role() },
		{ id: 'state', header: m.admin_col_state() },
		{ id: 'invitedBy', header: m.admin_col_invited_by() },
		{ id: 'created', header: m.admin_col_created(), nowrap: true },
		{ id: 'expires', header: m.admin_col_expires(), nowrap: true },
		{ id: 'actions', header: m.admin_col_actions(), nowrap: true }
	]);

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
	let emailInput = $state<HTMLInputElement | null>(null);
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

	let dialogOpen = $state(false);
	let pending = $state<{ kind: 'resend' | 'revoke'; id: string; email: string } | null>(null);
	let confirming = $state(false);

	function ask(kind: 'resend' | 'revoke', row: { id: string; email: string }) {
		pending = { kind, id: row.id, email: row.email };
		dialogOpen = true;
	}

	const submitConfirmation: SubmitFunction = () => {
		confirming = true;
		return async ({ update }) => {
			await update();
			confirming = false;
			dialogOpen = false;
		};
	};

	const open = (row: Invitation) => row.status === 'pending' || row.status === 'expired';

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
	<title>{pageTitle(m.admin_invitations_title())}</title>
</svelte:head>

<h1 class="text-heading">{m.admin_invitations_title()}</h1>
<p class="mt-2 max-w-prose text-ink-muted">{m.admin_invitations_intro({ days })}</p>

<div bind:this={banner} class="mt-4 scroll-mt-4">
	<div role="status" aria-live="polite">
		{#if done}
			<Alert tone="success" live="off">{doneText[done.form](done.email)}</Alert>
		{/if}
	</div>
	{#if problem}
		<Alert tone="error">{problemText[problem.problem](problem.email ?? '')}</Alert>
	{/if}
</div>

<section aria-labelledby="invite-heading" class="mt-4">
	<Card>
		<h2 id="invite-heading" class="text-heading">{m.admin_invite_heading()}</h2>
		<form method="POST" action="?/create" use:enhance={submitCreate} class="mt-4 grid gap-4">
			<div class="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
				<Field label={m.admin_invite_email()}>
					<Input
						bind:ref={emailInput}
						name="email"
						type="email"
						size="dense"
						required
						autocomplete="off"
						spellcheck={false}
						maxlength={254}
						value={form?.values?.email ?? ''}
					/>
				</Field>
				<Field label={m.admin_invite_role()}>
					<Select
						name="role"
						size="dense"
						options={roleOptions}
						value={form?.values?.role ?? 'member'}
					/>
				</Field>
				<Field label={m.admin_invite_locale()}>
					<Select
						name="locale"
						size="dense"
						options={languageOptions}
						value={form?.values?.locale ?? data.defaultLocale}
					/>
				</Field>
			</div>
			<p class="max-w-prose text-caption text-ink-muted">{m.admin_invite_hint()}</p>
			<div>
				<Button type="submit" size="dense" loading={creating}>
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
		<Field label={m.admin_filter_search()} class="min-w-52 flex-1">
			<Input name="q" type="search" size="dense" value={data.filters.q} maxlength={254} />
		</Field>
		<Field label={m.admin_filter_state()}>
			<Select name="state" size="dense" options={stateOptions} value={data.filters.state} />
		</Field>
		<Button type="submit" variant="secondary" size="dense">{m.admin_filter_apply()}</Button>
		{#if filtered}
			<Link href={resolve('/admin/invitations')} class="px-2">{m.admin_filter_reset()}</Link>
		{/if}
	</form>

	<div class="mt-4">
		<Table
			caption={m.admin_invitations_caption()}
			{columns}
			rows={data.invitations}
			rowKey={(row: Invitation) => row.id}
			density="dense"
			minWidth="48rem"
			scrollHint={m.ui_table_scroll_hint()}
		>
			{#snippet cell(row: Invitation, column: TableColumn)}
				{#if column.id === 'address'}
					{row.email}
				{:else if column.id === 'role'}
					{roleLabel[row.role]()}
				{:else if column.id === 'state'}
					<Chip tone={row.status === 'pending' ? 'accent' : 'neutral'}>
						{stateLabel[row.status]()}
					</Chip>
				{:else if column.id === 'invitedBy'}
					{row.invitedBy ?? m.admin_invited_by_system()}
				{:else if column.id === 'created'}
					<time datetime={row.createdAt}>
						{formatMoment(row.createdAt, locale, data.timeZone)}
					</time>
				{:else if column.id === 'expires'}
					{#if open(row)}
						<time datetime={row.expiresAt}>
							{formatMoment(row.expiresAt, locale, data.timeZone)}
						</time>
					{:else}
						<span aria-hidden="true">–</span>
					{/if}
				{:else if open(row)}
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
			{/snippet}
			{#snippet empty()}
				{#if filtered}
					<EmptyState
						icon="mail"
						title={m.admin_empty_filtered_title()}
						text={m.admin_empty_filtered_text()}
					>
						{#snippet action()}
							<Link href={resolve('/admin/invitations')}>{m.admin_empty_filtered_action()}</Link>
						{/snippet}
					</EmptyState>
				{:else}
					<EmptyState icon="mail" title={m.admin_empty_title()} text={m.admin_empty_text()}>
						{#snippet action()}
							<Button size="dense" disabled={!hydrated.current} onclick={() => emailInput?.focus()}>
								{m.admin_empty_action()}
							</Button>
						{/snippet}
					</EmptyState>
				{/if}
			{/snippet}
		</Table>
	</div>

	<div class="mt-3">
		<Pagination
			label={m.admin_invitations_caption()}
			labels={{
				first: m.admin_page_first(),
				previous: m.ui_page_previous(),
				next: m.admin_page_next()
			}}
			first={data.hasPrevious ? `${resolve('/admin/invitations')}${pageQuery(null)}` : null}
			next={data.nextCursor !== null
				? `${resolve('/admin/invitations')}${pageQuery(data.nextCursor)}`
				: null}
		/>
	</div>
</section>

<Dialog
	bind:open={dialogOpen}
	tone={pending?.kind === 'revoke' ? 'destructive' : 'default'}
	title={pending?.kind === 'resend' ? m.admin_resend_title() : m.admin_revoke_title()}
	confirmLabel={pending?.kind === 'resend' ? m.admin_resend_confirm() : m.admin_revoke_confirm()}
	cancelLabel={m.admin_cancel()}
	confirmForm="confirm-invitation"
	busy={confirming}
	onclose={() => (pending = null)}
>
	{#if pending}
		<form
			id="confirm-invitation"
			method="POST"
			action={pending.kind === 'resend' ? '?/resend' : '?/revoke'}
			use:enhance={submitConfirmation}
			class="grid gap-4"
		>
			<Input type="hidden" name="id" value={pending.id} />
			<p>
				{pending.kind === 'resend'
					? m.admin_resend_text({ email: pending.email, days })
					: m.admin_revoke_text({ email: pending.email })}
			</p>
			{#if pending.kind === 'resend'}
				<Field label={m.admin_invite_locale()}>
					<Select name="locale" size="dense" options={languageOptions} value={data.defaultLocale} />
				</Field>
			{/if}
		</form>
	{/if}
</Dialog>
