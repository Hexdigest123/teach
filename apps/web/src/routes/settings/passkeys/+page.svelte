<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount, tick } from 'svelte';
	import { pageTitle } from '#lib/brand.ts';
	import Alert from '#lib/components/Alert.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import ItemList from '#lib/components/ItemList.svelte';
	import Notices from '#lib/components/Notices.svelte';
	import StepUpDialog from '#lib/components/StepUpDialog.svelte';
	import type { Notice } from '#lib/components/types.ts';
	import { deviceName } from '#lib/device-name.ts';
	import { formatWait } from '#lib/format-wait.ts';
	import { formatMoment } from '#lib/format.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { passkeysSupported, registerPasskey } from '#lib/passkey-client.ts';
	import type { PasskeyProblem } from '#lib/server/settings/passkeys.ts';
	import { isStepUpRequired } from '#lib/step-up.ts';
	import { DISPLAY_NAME_MAX_LENGTH, normaliseDisplayName } from '@teach/core';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const hydrated = useHydrated();
	const locale = getLocale();

	const kindLabel: Record<string, () => string> = {
		singleDevice: () => m.settings_passkeys_kind_single(),
		multiDevice: () => m.settings_passkeys_kind_multi()
	};
	const problemText: Record<PasskeyProblem, () => string> = {
		invalid_name: () => m.settings_problem_name({ max: DISPLAY_NAME_MAX_LENGTH }),
		not_found: () => m.settings_passkeys_problem_not_found(),
		invalid_form: () => m.settings_passkeys_problem_failed()
	};

	const nameOf = (passkey: { name: string | null }) =>
		passkey.name === null || passkey.name === '' ? m.settings_passkeys_unnamed() : passkey.name;

	type Passkey = PageProps['data']['passkeys'][number];

	let notice = $state<Notice | null>(null);
	let notices = $state<{ focus: () => void }>();
	const problem = (text: string) => (notice = { tone: 'error', text });

	/** Says what happened and puts the focus there, because the row it came from may be gone. */
	async function say(next: Notice) {
		notice = next;
		await tick();
		notices?.focus();
	}

	// Adding a passkey.
	let newName = $state('');
	// A name that says where the passkey lives, to be kept or changed: the same as the welcome page offers.
	onMount(() => {
		newName = deviceName(navigator.userAgent) ?? '';
	});
	let adding = $state(false);
	let signingOut = $state(false);
	/** The session is older than a day: a passkey is added only after a fresh sign-in. */
	let freshNeeded = $state(false);
	const supported = $derived(hydrated.current && passkeysSupported());

	function tooManyTries(retryAfterSeconds: number | undefined): string {
		return retryAfterSeconds === undefined
			? m.settings_passkeys_rate_limited_later()
			: m.settings_passkeys_rate_limited({ wait: formatWait(retryAfterSeconds, locale) });
	}

	async function addPasskey(event: SubmitEvent) {
		event.preventDefault();
		if (adding) return;
		freshNeeded = false;
		notice = null;
		let name: string | undefined;
		if (newName.trim() !== '') {
			name = normaliseDisplayName(newName);
			if (name === undefined) {
				problem(m.settings_problem_name({ max: DISPLAY_NAME_MAX_LENGTH }));
				return;
			}
		}
		adding = true;
		const result = await registerPasskey({ name });
		adding = false;
		if (result.ok) {
			newName = '';
			await invalidateAll();
			await say({ tone: 'info', text: m.settings_passkeys_add_done() });
			return;
		}
		switch (result.reason) {
			case 'cancelled':
				break;
			case 'already_registered':
				await say({ tone: 'info', text: m.settings_passkeys_add_already() });
				break;
			case 'unsupported':
				await say({ tone: 'error', text: m.settings_passkeys_add_unsupported() });
				break;
			case 'rate_limited':
				await say({ tone: 'error', text: tooManyTries(result.retryAfterSeconds) });
				break;
			case 'no_session':
				// Explained next to the button, with the way to sign in again.
				freshNeeded = true;
				break;
			default:
				await say({ tone: 'error', text: m.settings_passkeys_add_failed() });
		}
	}

	// A person who is signed in is sent away from the sign-in page, so they sign out first
	// and land on the sign-in page with the way back to this one.
	const signInAgain: SubmitFunction = () => {
		signingOut = true;
		return ({ result }) => {
			if (result.type === 'redirect') {
				const back = encodeURIComponent(resolve('/settings/passkeys'));
				window.location.assign(`${resolve('/sign-in')}?redirectTo=${back}`);
				return;
			}
			signingOut = false;
		};
	};

	// The confirmation that opens when the last passkey is removed.
	let stepUp = $state<{ confirm: () => Promise<boolean> }>();

	// Renaming.
	let renameOpen = $state(false);
	let renaming = $state<{ id: string; name: string } | null>(null);
	let renameProblem = $state<string | null>(null);
	let renameBusy = $state(false);

	function askRename(passkey: { id: string; name: string | null }) {
		renaming = { id: passkey.id, name: passkey.name ?? '' };
		renameProblem = null;
		renameOpen = true;
	}

	const submitRename: SubmitFunction = () => {
		renameBusy = true;
		return async ({ result, update }) => {
			renameBusy = false;
			if (result.type === 'success' && result.data?.done === true) {
				renameOpen = false;
				await update({ reset: false });
				await say({
					tone: 'info',
					text: m.settings_passkeys_renamed({ name: String(result.data.name ?? '') })
				});
			} else if (result.type === 'failure') {
				const found = result.data?.problem as PasskeyProblem | undefined;
				if (found === 'not_found') {
					renameOpen = false;
					await update({ reset: false });
					await say({ tone: 'error', text: problemText.not_found() });
				} else {
					renameProblem = problemText[found ?? 'invalid_form']();
				}
			} else {
				renameProblem = m.settings_passkeys_problem_failed();
			}
		};
	};

	// Removing.
	let removeOpen = $state(false);
	let removing = $state<{ id: string; name: string; last: boolean } | null>(null);
	let removeBusy = $state(false);

	function askRemove(passkey: { id: string; name: string | null }) {
		removing = {
			id: passkey.id,
			name: nameOf(passkey),
			last: data.passkeys.length === 1
		};
		removeOpen = true;
	}

	const submitRemove: SubmitFunction = ({ formElement }) => {
		removeBusy = true;
		const wasLast = removing?.last === true;
		return async ({ result, update }) => {
			removeBusy = false;
			// The last passkey goes only after the person confirmed it is them. Then the same
			// form is sent again, and the server finds the confirmation.
			if (result.type === 'error' && isStepUpRequired(result.error)) {
				if (await stepUp?.confirm()) formElement.requestSubmit();
				return;
			}
			if (result.type === 'success' && result.data?.done === true) {
				removeOpen = false;
				await update({ reset: false });
				const name = String(result.data.name ?? '') || m.settings_passkeys_unnamed();
				await say({
					tone: 'info',
					text: wasLast
						? m.settings_passkeys_removed_last({ name })
						: m.settings_passkeys_removed({ name })
				});
			} else if (result.type === 'failure') {
				removeOpen = false;
				await update({ reset: false });
				const found = result.data?.problem as PasskeyProblem | undefined;
				await say({ tone: 'error', text: problemText[found ?? 'invalid_form']() });
			} else {
				removeOpen = false;
				await say({ tone: 'error', text: m.settings_passkeys_problem_failed() });
			}
		};
	};
</script>

<svelte:head>
	<title>{pageTitle(`${m.settings_passkeys_title()} · ${m.settings_title()}`)}</title>
</svelte:head>

<StepUpDialog bind:this={stepUp} email={data.email} hasPasskey={data.passkeys.length > 0} />

<section aria-labelledby="passkeys-heading">
	<Card>
		<h2 id="passkeys-heading" class="text-heading">{m.settings_passkeys_title()}</h2>

		<!-- What happened is announced here and takes the focus, because its row may be gone. -->
		<Notices bind:this={notices} {notice} focusable class="mt-4" />

		{#if data.passkeys.length === 0}
			<EmptyState
				compact
				class="mt-6"
				headingLevel={3}
				icon="passkey"
				title={m.settings_passkeys_empty_title()}
				text={m.settings_passkeys_empty_text()}
			/>
		{:else}
			<ItemList
				label={m.settings_passkeys_list_label()}
				items={data.passkeys}
				itemKey={(passkey: Passkey) => passkey.id}
				class="mt-6"
			>
				{#snippet details(passkey: Passkey)}
					<p class="font-bold [overflow-wrap:anywhere]">{nameOf(passkey)}</p>
					<div class="flex flex-wrap items-center gap-2">
						<Chip>{(kindLabel[passkey.deviceType] ?? kindLabel.singleDevice)()}</Chip>
						{#if passkey.backedUp}
							<Chip>{m.settings_passkeys_backed_up()}</Chip>
						{/if}
					</div>
					<p class="text-caption text-ink-muted">
						{m.settings_passkeys_added({
							when: formatMoment(passkey.createdAt, locale, data.timeZone)
						})}
					</p>
				{/snippet}
				{#snippet actions(passkey: Passkey)}
					<Button
						variant="secondary"
						icon="edit"
						disabled={!hydrated.current}
						aria-label={m.settings_passkeys_rename_for({ name: nameOf(passkey) })}
						onclick={() => askRename(passkey)}
					>
						{m.settings_passkeys_rename()}
					</Button>
					<Button
						variant="secondary"
						icon="trash"
						disabled={!hydrated.current}
						aria-label={m.settings_passkeys_remove_for({ name: nameOf(passkey) })}
						onclick={() => askRemove(passkey)}
					>
						{m.settings_passkeys_remove()}
					</Button>
				{/snippet}
			</ItemList>
		{/if}
	</Card>
</section>

<section aria-labelledby="add-heading" class="mt-6">
	<Card>
		<h2 id="add-heading" class="text-heading">{m.settings_passkeys_add_title()}</h2>
		<form novalidate onsubmit={addPasskey} class="form-grid mt-4">
			<Field
				label={m.settings_passkeys_name_label()}
				hint={m.settings_passkeys_name_help({ max: DISPLAY_NAME_MAX_LENGTH })}
				class="form-wide"
			>
				<div class="flex flex-wrap gap-2">
					<div class="min-w-48 flex-1">
						<Input
							type="text"
							autocomplete="off"
							maxlength={DISPLAY_NAME_MAX_LENGTH * 2}
							bind:value={newName}
						/>
					</div>
					<Button type="submit" icon="plus" disabled={!supported || adding}>
						{adding ? m.settings_passkeys_adding() : m.settings_passkeys_add()}
					</Button>
				</div>
			</Field>
		</form>
		{#if hydrated.current && !supported}
			<p class="mt-3 text-caption text-ink-muted">{m.settings_passkeys_add_unsupported()}</p>
		{/if}

		{#if freshNeeded}
			<Alert tone="error" title={m.settings_passkeys_fresh_title()} class="mt-4">
				<div class="grid gap-3">
					<p>{m.settings_passkeys_fresh_text()}</p>
					<form method="POST" action={resolve('/sign-out')} use:enhance={signInAgain}>
						<Button type="submit" variant="secondary" icon="sign-in" disabled={signingOut}>
							{signingOut ? m.settings_passkeys_signing_out() : m.settings_passkeys_sign_in_again()}
						</Button>
					</form>
				</div>
			</Alert>
		{/if}
	</Card>
</section>

<Dialog
	bind:open={renameOpen}
	size="regular"
	initialFocus="content"
	title={m.settings_passkeys_rename_title()}
	confirmLabel={m.settings_passkeys_rename_save()}
	cancelLabel={m.settings_cancel()}
	confirmForm="rename-passkey"
	busy={renameBusy}
	onclose={() => (renaming = null)}
>
	{#if renaming}
		<form
			id="rename-passkey"
			method="POST"
			action="?/rename"
			use:enhance={submitRename}
			class="grid gap-4"
		>
			<Input type="hidden" name="id" value={renaming.id} />
			<Field
				label={m.settings_name_label()}
				hint={m.settings_name_help({ max: DISPLAY_NAME_MAX_LENGTH })}
				error={renameProblem}
			>
				<Input
					name="name"
					type="text"
					autocomplete="off"
					maxlength={DISPLAY_NAME_MAX_LENGTH * 2}
					value={renaming.name}
				/>
			</Field>
		</form>
	{/if}
</Dialog>

<Dialog
	bind:open={removeOpen}
	tone="destructive"
	size="regular"
	title={m.settings_passkeys_remove_title()}
	confirmLabel={m.settings_passkeys_remove_confirm()}
	cancelLabel={m.settings_cancel()}
	confirmForm="remove-passkey"
	busy={removeBusy}
	onclose={() => (removing = null)}
>
	{#if removing}
		<form
			id="remove-passkey"
			method="POST"
			action="?/remove"
			use:enhance={submitRemove}
			class="grid gap-4"
		>
			<Input type="hidden" name="id" value={removing.id} />
			<p>
				{removing.last
					? m.settings_passkeys_remove_last_text({ name: removing.name })
					: m.settings_passkeys_remove_text({ name: removing.name })}
			</p>
		</form>
	{/if}
</Dialog>
