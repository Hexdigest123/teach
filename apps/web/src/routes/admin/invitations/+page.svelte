<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import DataTable from '#lib/components/DataTable.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Select from '#lib/components/Select.svelte';
	import type { DataColumn, DataFilter, Notice } from '#lib/components/types.ts';
	import { formatMoment } from '#lib/format.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, locales } from '#lib/paraglide/runtime.js';
	import type { Problem } from '#lib/server/admin/invitations.ts';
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
	const filters = $derived<DataFilter[]>([
		{
			id: 'state',
			label: m.admin_filter_state(),
			options: [
				{ value: '', label: m.admin_filter_all() },
				...states.map((state) => ({ value: state, label: stateLabel[state]() }))
			]
		},
		{
			id: 'role',
			label: m.admin_col_role(),
			options: [{ value: '', label: m.admin_filter_all() }, ...roleOptions]
		}
	]);

	// The address and the state stay in the row; the rest goes into the details on a narrow screen.
	const columns = $derived<DataColumn<Invitation>[]>([
		{
			id: 'email',
			header: m.admin_col_address(),
			rowHeader: true,
			sortable: true,
			minWidth: '12rem'
		},
		{ id: 'role', header: m.admin_col_role(), sortable: true, collapse: true },
		{ id: 'status', header: m.admin_col_state(), sortable: true },
		{ id: 'invitedBy', header: m.admin_col_invited_by(), sortable: true, collapse: true },
		{
			id: 'createdAt',
			header: m.admin_col_created(),
			sortable: true,
			firstDirection: 'desc',
			nowrap: true,
			collapse: true
		},
		{
			id: 'expiresAt',
			header: m.admin_col_expires(),
			sortable: true,
			firstDirection: 'desc',
			nowrap: true,
			collapse: true
		},
		{ id: 'actions', header: m.admin_col_actions(), headerHidden: true, nowrap: true }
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
	// The message sits above the table; the action may have been taken far below it.
	const notice = $derived<Notice | null>(
		done
			? { tone: 'success', text: doneText[done.form](done.email) }
			: problem
				? { tone: 'error', text: problemText[problem.problem](problem.email ?? '') }
				: null
	);
	const path = resolve('/admin/invitations');
	const loading = $derived(navigating.to?.route.id === page.route.id);

	let creating = $state(false);
	let emailInput = $state<HTMLInputElement | null>(null);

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
</script>

<svelte:head>
	<title>{pageTitle(m.admin_invitations_title())}</title>
</svelte:head>

<PageHeader size="heading" title={m.admin_invitations_title()} />

<Notices {notice} reveal class="mt-4" />

<section aria-labelledby="invite-heading" class="mt-6">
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
			<div>
				<Button type="submit" size="dense" loading={creating}>
					{creating ? m.admin_invite_sending() : m.admin_invite_submit()}
				</Button>
			</div>
		</form>
	</Card>
</section>

<section class="mt-8" aria-busy={confirming}>
	<DataTable
		caption={m.admin_invitations_caption()}
		{path}
		table={data.table}
		{columns}
		rows={data.invitations}
		rowKey={(row: Invitation) => row.id}
		searchLabel={m.admin_filter_search()}
		{filters}
		{loading}
		error={data.failed}
		expandLabel={(row: Invitation) => m.admin_invitation_details_for({ email: row.email })}
	>
		{#snippet cell(row: Invitation, column: DataColumn<Invitation>)}
			{#if column.id === 'email'}
				{row.email}
			{:else if column.id === 'role'}
				{roleLabel[row.role]()}
			{:else if column.id === 'status'}
				<Chip tone={row.status === 'pending' ? 'accent' : 'neutral'}>
					{stateLabel[row.status]()}
				</Chip>
			{:else if column.id === 'invitedBy'}
				{row.invitedBy ?? m.admin_invited_by_system()}
			{:else if column.id === 'createdAt'}
				<time datetime={row.createdAt}>
					{formatMoment(row.createdAt, locale, data.timeZone)}
				</time>
			{:else if column.id === 'expiresAt'}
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
			<EmptyState
				icon="mail"
				headingLevel={3}
				compact
				title={m.admin_empty_title()}
				text={m.admin_empty_text()}
			>
				{#snippet action()}
					<Button size="dense" disabled={!hydrated.current} onclick={() => emailInput?.focus()}>
						{m.admin_empty_action()}
					</Button>
				{/snippet}
			</EmptyState>
		{/snippet}
	</DataTable>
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
