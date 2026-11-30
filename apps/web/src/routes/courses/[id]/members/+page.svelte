<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { pageTitle } from '#lib/brand.ts';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Link from '#lib/components/Link.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Select from '#lib/components/Select.svelte';
	import Table from '#lib/components/Table.svelte';
	import type { Notice, TableColumn } from '#lib/components/types.ts';
	import { roleLabel } from '#lib/courses/labels.ts';
	import { formatMoment } from '#lib/format.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { MembersProblem } from '#lib/server/sharing/members.ts';
	import { assignableRoles, locales } from '@teach/core';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	type Member = PageProps['data']['members'][number];
	type Invitation = PageProps['data']['invitations'][number];

	const locale = getLocale();
	const languageName: Record<string, string> = { de: 'Deutsch', en: 'English' };
	const languageOptions = locales.map((code) => ({
		value: code,
		label: languageName[code] ?? code,
		lang: code
	}));
	const roleOptions = assignableRoles.map((role) => ({ value: role, label: roleLabel[role]() }));

	const problemText: Record<MembersProblem, () => string> = {
		invalid_form: () => m.sharing_problem_invalid_form(),
		invalid_email: () => m.sharing_problem_invalid_email(),
		already_member: () => m.sharing_problem_already_member(),
		not_found: () => m.sharing_problem_not_found(),
		not_member: () => m.sharing_problem_not_member(),
		mail_failed: () => m.sharing_problem_mail_failed(),
		accepted: () => m.sharing_problem_failed(),
		revoked: () => m.sharing_problem_failed(),
		expired: () => m.sharing_problem_failed(),
		wrong_account: () => m.sharing_problem_failed(),
		is_owner: () => m.sharing_problem_failed(),
		failed: () => m.sharing_problem_failed()
	};
	const doneText = {
		invite: () => m.sharing_invited(),
		revoke: () => m.sharing_revoked(),
		role: () => m.sharing_role_saved(),
		remove: () => m.sharing_removed(),
		leave: () => m.sharing_removed()
	} as const;

	const notice = $derived<Notice | null>(
		form === null || form === undefined
			? null
			: 'problem' in form
				? { tone: 'error', text: problemText[form.problem as MembersProblem]() }
				: 'done' in form
					? { tone: 'success', text: doneText[form.form]() }
					: null
	);
	const inviteValues = $derived(
		form && 'values' in form && form.values ? form.values : { email: '', role: 'learner' }
	);

	const memberColumns: TableColumn[] = [
		{ id: 'name', header: m.sharing_col_name(), rowHeader: true },
		{ id: 'email', header: m.sharing_col_email(), collapse: true },
		{ id: 'role', header: m.sharing_col_role() },
		{ id: 'actions', header: m.sharing_col_actions(), headerHidden: true, align: 'end' }
	];
	const invitationColumns: TableColumn[] = [
		{ id: 'email', header: m.sharing_col_email(), rowHeader: true },
		{ id: 'role', header: m.sharing_col_role() },
		{ id: 'status', header: m.sharing_col_status() },
		{ id: 'actions', header: m.sharing_col_actions(), headerHidden: true, align: 'end' }
	];
</script>

<svelte:head>
	<title>{pageTitle(`${m.sharing_members_title()} · ${data.course.title}`)}</title>
</svelte:head>

<Link href={resolve('/courses/[id]', { id: data.course.id })} variant="standalone">
	{m.sharing_back()}
</Link>
<PageHeader title={m.sharing_members_title()} class="mt-2" />

<Notices {notice} reveal class="mt-4" />

{#if data.canManage}
	<div class="mt-6 grid gap-6">
		<section aria-labelledby="invite-heading">
			<Card>
				<h2 id="invite-heading" class="text-heading">{m.sharing_invite_heading()}</h2>
				<form method="POST" action="?/invite" use:enhance class="mt-4 grid max-w-xl gap-4">
					<Field label={m.sharing_invite_email()}>
						<Input
							name="email"
							type="email"
							required
							autocomplete="off"
							invalid={form?.form === 'invite' && 'problem' in form}
							value={inviteValues.email}
						/>
					</Field>
					<Field label={m.sharing_invite_role()}>
						<Select name="role" options={roleOptions} value={inviteValues.role} />
					</Field>
					<Field label={m.sharing_invite_language()}>
						<Select name="locale" options={languageOptions} value={data.defaultLocale} />
					</Field>
					<div>
						<Button type="submit" icon="mail">{m.sharing_invite_send()}</Button>
					</div>
				</form>
			</Card>
		</section>

		<section aria-label={m.sharing_members_caption()}>
			<Table
				caption={m.sharing_members_caption()}
				columns={memberColumns}
				rows={data.members}
				rowKey={(row: Member) => row.userId}
				density="dense"
			>
				{#snippet cell(row: Member, column: TableColumn)}
					{#if column.id === 'name'}
						<span class="font-medium [overflow-wrap:anywhere]">{row.name}</span>
						{#if row.you}<Chip>{m.sharing_you()}</Chip>{/if}
					{:else if column.id === 'email'}
						<span class="[overflow-wrap:anywhere]">{row.email}</span>
					{:else if column.id === 'role'}
						{#if row.role === 'owner'}
							<Chip>{roleLabel.owner()}</Chip>
						{:else}
							<form method="POST" action="?/role" use:enhance class="flex items-center gap-2">
								<Input type="hidden" name="userId" value={row.userId} />
								<Select
									name="role"
									options={roleOptions}
									value={row.role}
									aria-label={m.sharing_role_label()}
								/>
								<Button type="submit" variant="secondary">{m.sharing_role_save()}</Button>
							</form>
						{/if}
					{:else if column.id === 'actions'}
						{#if row.role !== 'owner'}
							<form method="POST" action="?/remove" use:enhance>
								<Input type="hidden" name="userId" value={row.userId} />
								<Button type="submit" variant="danger" icon="trash">{m.sharing_remove()}</Button>
							</form>
						{/if}
					{/if}
				{/snippet}
			</Table>
		</section>

		<section aria-label={m.sharing_invitations_caption()}>
			{#if data.invitations.length === 0}
				<EmptyState title={m.sharing_invitations_empty()} icon="invitation" compact />
			{:else}
				<Table
					caption={m.sharing_invitations_caption()}
					columns={invitationColumns}
					rows={data.invitations}
					rowKey={(row: Invitation) => row.id}
					density="dense"
				>
					{#snippet cell(row: Invitation, column: TableColumn)}
						{#if column.id === 'email'}
							<span class="[overflow-wrap:anywhere]">{row.email}</span>
						{:else if column.id === 'role'}
							{roleLabel[row.role]()}
						{:else if column.id === 'status'}
							{#if row.status === 'expired'}
								<Chip>{m.sharing_status_expired()}</Chip>
							{:else}
								<Chip>{m.sharing_status_pending()}</Chip>
							{/if}
							<span class="text-caption text-ink-muted">
								{m.sharing_col_expires()}: {formatMoment(row.expiresAt, locale, 'UTC')}
							</span>
						{:else if column.id === 'actions'}
							<form method="POST" action="?/revoke" use:enhance>
								<Input type="hidden" name="id" value={row.id} />
								<Button type="submit" variant="secondary">{m.sharing_revoke()}</Button>
							</form>
						{/if}
					{/snippet}
				</Table>
			{/if}
		</section>
	</div>
{:else}
	<section class="mt-6" aria-labelledby="own-heading">
		<Card>
			<h2 id="own-heading" class="text-heading">{m.sharing_your_role()}</h2>
			<p class="mt-3"><Chip icon="user">{roleLabel[data.role]()}</Chip></p>
			{#if data.canLeave}
				<form method="POST" action="?/leave" use:enhance class="mt-4">
					<Button type="submit" variant="danger">{m.sharing_leave()}</Button>
				</form>
			{/if}
		</Card>
	</section>
{/if}
