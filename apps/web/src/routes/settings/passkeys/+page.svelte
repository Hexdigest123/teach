<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount, tick } from 'svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Chip from '#lib/components/Chip.svelte';
	import StepUpDialog from '#lib/components/StepUpDialog.svelte';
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

	const field =
		'min-h-11 w-full rounded-control border-2 border-line-strong bg-surface-raised px-3 text-ink';
	const dialogClass =
		'm-auto w-[min(34rem,calc(100vw-2rem))] rounded-sheet border-2 border-line bg-surface-raised p-6 text-ink shadow-xl';
	const infoClass =
		'rounded-control border-2 border-accent-deep bg-accent-tint px-4 py-3 font-medium text-accent-text';
	const errorClass =
		'rounded-control border-2 border-danger-deep bg-danger-tint px-4 py-3 font-medium text-danger-text';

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

	let notice = $state<{ kind: 'info' | 'error'; text: string } | null>(null);
	let noticeBox = $state<HTMLDivElement>();
	const problem = (text: string) => (notice = { kind: 'error', text });

	/** Says what happened and puts the focus there, because the row it came from may be gone. */
	async function say(next: { kind: 'info' | 'error'; text: string }) {
		notice = next;
		await tick();
		noticeBox?.focus();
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
			await say({ kind: 'info', text: m.settings_passkeys_add_done() });
			return;
		}
		switch (result.reason) {
			case 'cancelled':
				break;
			case 'already_registered':
				await say({ kind: 'info', text: m.settings_passkeys_add_already() });
				break;
			case 'unsupported':
				await say({ kind: 'error', text: m.settings_passkeys_add_unsupported() });
				break;
			case 'rate_limited':
				await say({ kind: 'error', text: tooManyTries(result.retryAfterSeconds) });
				break;
			case 'no_session':
				// Explained next to the button, with the way to sign in again.
				freshNeeded = true;
				break;
			default:
				await say({ kind: 'error', text: m.settings_passkeys_add_failed() });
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
	let renameDialog = $state<HTMLDialogElement>();
	let renaming = $state<{ id: string; name: string } | null>(null);
	let renameProblem = $state<string | null>(null);
	let renameBusy = $state(false);

	async function askRename(passkey: { id: string; name: string | null }) {
		renaming = { id: passkey.id, name: passkey.name ?? '' };
		renameProblem = null;
		await tick();
		renameDialog?.showModal();
	}

	const submitRename: SubmitFunction = () => {
		renameBusy = true;
		return async ({ result, update }) => {
			renameBusy = false;
			if (result.type === 'success' && result.data?.done === true) {
				renameDialog?.close();
				await update({ reset: false });
				await say({
					kind: 'info',
					text: m.settings_passkeys_renamed({ name: String(result.data.name ?? '') })
				});
			} else if (result.type === 'failure') {
				const found = result.data?.problem as PasskeyProblem | undefined;
				if (found === 'not_found') {
					renameDialog?.close();
					await update({ reset: false });
					await say({ kind: 'error', text: problemText.not_found() });
				} else {
					renameProblem = problemText[found ?? 'invalid_form']();
				}
			} else {
				renameProblem = m.settings_passkeys_problem_failed();
			}
		};
	};

	// Removing.
	let removeDialog = $state<HTMLDialogElement>();
	let removing = $state<{ id: string; name: string; last: boolean } | null>(null);
	let removeBusy = $state(false);

	async function askRemove(passkey: { id: string; name: string | null }) {
		removing = {
			id: passkey.id,
			name: nameOf(passkey),
			last: data.passkeys.length === 1
		};
		await tick();
		removeDialog?.showModal();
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
				removeDialog?.close();
				await update({ reset: false });
				const name = String(result.data.name ?? '') || m.settings_passkeys_unnamed();
				await say({
					kind: 'info',
					text: wasLast
						? m.settings_passkeys_removed_last({ name })
						: m.settings_passkeys_removed({ name })
				});
			} else if (result.type === 'failure') {
				removeDialog?.close();
				await update({ reset: false });
				const found = result.data?.problem as PasskeyProblem | undefined;
				await say({ kind: 'error', text: problemText[found ?? 'invalid_form']() });
			} else {
				removeDialog?.close();
				await say({ kind: 'error', text: m.settings_passkeys_problem_failed() });
			}
		};
	};
</script>

<svelte:head>
	<title>{m.settings_passkeys_title()} · {m.settings_title()} · teach</title>
</svelte:head>

<StepUpDialog bind:this={stepUp} email={data.email} hasPasskey={data.passkeys.length > 0} />

<section aria-labelledby="passkeys-heading">
	<Card>
		<h2 id="passkeys-heading" class="text-heading">{m.settings_passkeys_title()}</h2>
		<p class="mt-2 max-w-prose text-ink-muted">{m.settings_passkeys_intro()}</p>

		<!-- What happened is announced here and takes the focus, because its row may be gone. -->
		<div bind:this={noticeBox} tabindex="-1" class="my-4 scroll-mt-4 outline-offset-2">
			<div role="status" aria-live="polite">
				{#if notice?.kind === 'info'}
					<p class={infoClass}>{notice.text}</p>
				{/if}
			</div>
			{#if notice?.kind === 'error'}
				<p role="alert" class={errorClass}>{notice.text}</p>
			{/if}
		</div>

		{#if data.passkeys.length === 0}
			<div
				class="flex flex-col items-center gap-2 rounded-card border-2 border-line px-4 py-6 text-center"
			>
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
					<circle cx="17" cy="24" r="8" />
					<path d="M25 24h17M36 24v7M42 24v5" />
				</svg>
				<h3 class="text-heading">{m.settings_passkeys_empty_title()}</h3>
				<p class="max-w-prose text-ink-muted">{m.settings_passkeys_empty_text()}</p>
			</div>
		{:else}
			<ul aria-label={m.settings_passkeys_list_label()} class="grid gap-3">
				{#each data.passkeys as passkey (passkey.id)}
					<li
						class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-card border-2 border-line p-4"
					>
						<div class="grid min-w-0 gap-1.5">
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
						</div>
						<div class="flex flex-wrap gap-3">
							<Button
								variant="secondary"
								disabled={!hydrated.current}
								aria-label={m.settings_passkeys_rename_for({ name: nameOf(passkey) })}
								onclick={() => askRename(passkey)}
							>
								{m.settings_passkeys_rename()}
							</Button>
							<Button
								variant="secondary"
								disabled={!hydrated.current}
								aria-label={m.settings_passkeys_remove_for({ name: nameOf(passkey) })}
								onclick={() => askRemove(passkey)}
							>
								{m.settings_passkeys_remove()}
							</Button>
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	</Card>
</section>

<section aria-labelledby="add-heading" class="mt-6">
	<Card>
		<h2 id="add-heading" class="text-heading">{m.settings_passkeys_add_title()}</h2>
		<form novalidate onsubmit={addPasskey} class="mt-4 grid max-w-xl gap-4">
			<div class="grid gap-1.5">
				<label for="passkey-name" class="font-medium">{m.settings_passkeys_name_label()}</label>
				<input
					id="passkey-name"
					type="text"
					autocomplete="off"
					maxlength={DISPLAY_NAME_MAX_LENGTH * 2}
					aria-describedby="passkey-name-help"
					bind:value={newName}
					class={field}
				/>
				<p id="passkey-name-help" class="text-caption text-ink-muted">
					{m.settings_passkeys_name_help({ max: DISPLAY_NAME_MAX_LENGTH })}
				</p>
			</div>
			<div>
				<Button type="submit" disabled={!supported || adding}>
					{adding ? m.settings_passkeys_adding() : m.settings_passkeys_add()}
				</Button>
			</div>
		</form>
		{#if hydrated.current && !supported}
			<p class="mt-3 text-caption text-ink-muted">{m.settings_passkeys_add_unsupported()}</p>
		{/if}

		{#if freshNeeded}
			<div role="alert" class="mt-4 grid max-w-xl gap-3 {errorClass}">
				<p class="font-bold">{m.settings_passkeys_fresh_title()}</p>
				<p class="font-normal">{m.settings_passkeys_fresh_text()}</p>
				<form method="POST" action={resolve('/sign-out')} use:enhance={signInAgain}>
					<Button type="submit" variant="secondary" disabled={signingOut}>
						{signingOut ? m.settings_passkeys_signing_out() : m.settings_passkeys_sign_in_again()}
					</Button>
				</form>
			</div>
		{/if}
	</Card>
</section>

<dialog
	bind:this={renameDialog}
	aria-labelledby="rename-title"
	onclose={() => (renaming = null)}
	class={dialogClass}
>
	{#if renaming}
		<form method="POST" action="?/rename" use:enhance={submitRename} class="grid gap-4">
			<input type="hidden" name="id" value={renaming.id} />
			<h2 id="rename-title" class="text-heading">{m.settings_passkeys_rename_title()}</h2>
			<div class="grid gap-1.5">
				<label for="rename-name" class="font-medium">{m.settings_name_label()}</label>
				<input
					id="rename-name"
					name="name"
					type="text"
					autocomplete="off"
					maxlength={DISPLAY_NAME_MAX_LENGTH * 2}
					aria-invalid={renameProblem !== null}
					aria-describedby="rename-help"
					value={renaming.name}
					class={field}
				/>
				<p id="rename-help" class="text-caption text-ink-muted">
					{m.settings_name_help({ max: DISPLAY_NAME_MAX_LENGTH })}
				</p>
			</div>
			<div role="alert">
				{#if renameProblem}
					<p class={errorClass}>{renameProblem}</p>
				{/if}
			</div>
			<div class="flex flex-wrap justify-end gap-3">
				<Button variant="secondary" onclick={() => renameDialog?.close()}>
					{m.settings_cancel()}
				</Button>
				<Button type="submit" disabled={renameBusy}>{m.settings_passkeys_rename_save()}</Button>
			</div>
		</form>
	{/if}
</dialog>

<dialog
	bind:this={removeDialog}
	aria-labelledby="remove-title"
	onclose={() => (removing = null)}
	class={dialogClass}
>
	{#if removing}
		<form method="POST" action="?/remove" use:enhance={submitRemove} class="grid gap-4">
			<input type="hidden" name="id" value={removing.id} />
			<h2 id="remove-title" class="text-heading">{m.settings_passkeys_remove_title()}</h2>
			<p class="[overflow-wrap:anywhere]">
				{removing.last
					? m.settings_passkeys_remove_last_text({ name: removing.name })
					: m.settings_passkeys_remove_text({ name: removing.name })}
			</p>
			<div class="flex flex-wrap justify-end gap-3">
				<Button variant="secondary" autofocus onclick={() => removeDialog?.close()}>
					{m.settings_cancel()}
				</Button>
				<Button type="submit" variant="danger" disabled={removeBusy}>
					{m.settings_passkeys_remove_confirm()}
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
