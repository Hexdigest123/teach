<script lang="ts">
	import { tick } from 'svelte';
	import Button from '#lib/components/Button.svelte';
	import { formatWait } from '#lib/format-wait.ts';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { confirmWithPasskey, passkeysSupported } from '#lib/passkey-client.ts';
	import { confirmWithCode, sendStepUpCode } from '#lib/step-up-client.ts';
	import { STEP_UP_MINUTES } from '#lib/step-up.ts';

	interface Props {
		/** The address of the signed-in person, which a code is mailed to. */
		email: string;
		/** Whether the account has a passkey to offer. Without one only the code is offered. */
		hasPasskey?: boolean;
	}

	let { email, hasPasskey = true }: Props = $props();

	/** The sign-in allows five tries for a code, and so does a confirmation. */
	const codeAttempts = 5;

	const hydrated = useHydrated();

	let dialog = $state<HTMLDialogElement>();
	let codeInput = $state<HTMLInputElement>();
	let choices = $state<HTMLDivElement>();

	/** choose: the way to confirm. code: the six digits from the mail. */
	let step = $state<'choose' | 'code'>('choose');
	let busy = $state<'passkey' | 'sending' | 'checking' | null>(null);
	let notice = $state<{ kind: 'error' | 'info'; text: string } | null>(null);
	let code = $state('');
	let wrongCodes = $state(0);
	let passkeyGone = $state(false);

	let settle: ((confirmed: boolean) => void) | undefined;

	const offerPasskey = $derived(
		hasPasskey && !passkeyGone && hydrated.current && passkeysSupported()
	);
	const spent = $derived(wrongCodes >= codeAttempts);

	const noticeClass =
		'flex items-start gap-3 rounded-control border-2 border-line-strong bg-surface-sunken px-3 py-2 text-ink';
	const markerClass =
		'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-ink text-sm leading-none font-black';
	const fieldClass =
		'min-h-12 w-full rounded-control border-2 border-line-strong bg-surface-raised px-3 text-ink';

	const problem = (text: string) => (notice = { kind: 'error', text });

	function tooManyTries(retryAfterSeconds: number | undefined): string {
		return retryAfterSeconds === undefined
			? m.stepup_error_rate_limited_later()
			: m.stepup_error_rate_limited({ wait: formatWait(retryAfterSeconds, getLocale()) });
	}

	/**
	 * Opens the dialog and resolves when it is over: true after the person confirmed it is
	 * them, false when they gave up. The page that asked then sends its action again.
	 */
	export async function confirm(): Promise<boolean> {
		settle?.(false);
		step = 'choose';
		busy = null;
		notice = null;
		code = '';
		wrongCodes = 0;
		const confirmed = new Promise<boolean>((resolve) => (settle = resolve));
		await tick();
		dialog?.showModal();
		return confirmed;
	}

	function finish(confirmed: boolean) {
		const resolve = settle;
		settle = undefined;
		if (dialog?.open) dialog.close();
		resolve?.(confirmed);
	}

	// Closed with Escape, or by the button: nothing was confirmed.
	function closed() {
		const resolve = settle;
		settle = undefined;
		resolve?.(false);
	}

	async function withPasskey() {
		if (busy !== null) return;
		busy = 'passkey';
		notice = null;
		const result = await confirmWithPasskey();
		busy = null;
		if (result.ok) return finish(true);
		switch (result.reason) {
			case 'cancelled':
				break;
			case 'unsupported':
				passkeyGone = true;
				problem(m.stepup_error_passkey_unsupported());
				break;
			case 'no_passkey':
				passkeyGone = true;
				problem(m.stepup_error_no_passkey());
				break;
			case 'rate_limited':
				problem(tooManyTries(result.retryAfterSeconds));
				break;
			case 'session_ended':
				problem(m.stepup_error_session());
				break;
			default:
				problem(m.stepup_error_passkey_failed());
		}
	}

	async function askForCode(resent: boolean): Promise<boolean> {
		busy = 'sending';
		notice = null;
		const result = await sendStepUpCode(email);
		busy = null;
		if (result.ok) {
			wrongCodes = 0;
			code = '';
			notice = {
				kind: 'info',
				text: resent
					? m.stepup_code_resent({ email })
					: m.stepup_code_sent({ email, minutes: STEP_UP_MINUTES })
			};
			return true;
		}
		problem(
			result.reason === 'rate_limited'
				? tooManyTries(result.retryAfterSeconds)
				: m.stepup_error_generic()
		);
		return false;
	}

	async function sendCode() {
		if (busy !== null) return;
		if (!(await askForCode(false))) return;
		step = 'code';
		await tick();
		codeInput?.focus();
	}

	async function resend() {
		if (busy !== null) return;
		await askForCode(true);
		codeInput?.focus();
	}

	function keepDigits(event: Event & { currentTarget: HTMLInputElement }) {
		code = event.currentTarget.value.replace(/\D/g, '').slice(0, 6);
		event.currentTarget.value = code;
	}

	async function checkCode(event: SubmitEvent) {
		event.preventDefault();
		if (busy !== null || spent) return;
		if (!/^\d{6}$/.test(code)) {
			problem(m.stepup_error_code_format());
			return;
		}
		busy = 'checking';
		notice = null;
		const result = await confirmWithCode(code);
		busy = null;
		if (result.ok) return finish(true);
		switch (result.reason) {
			case 'wrong_code':
				wrongCodes += 1;
				problem(
					`${m.stepup_error_code_wrong()} ${
						wrongCodes >= codeAttempts
							? m.stepup_error_code_spent()
							: m.stepup_attempts_left({ remaining: codeAttempts - wrongCodes })
					}`
				);
				code = '';
				break;
			case 'too_many_attempts':
				wrongCodes = codeAttempts;
				problem(`${m.stepup_error_code_wrong()} ${m.stepup_error_code_spent()}`);
				break;
			case 'rate_limited':
				problem(tooManyTries(result.retryAfterSeconds));
				break;
			case 'session_ended':
				problem(m.stepup_error_session());
				break;
			case 'bad_format':
				problem(m.stepup_error_code_format());
				break;
			default:
				problem(m.stepup_error_generic());
		}
		await tick();
		codeInput?.focus();
	}

	async function back() {
		step = 'choose';
		notice = null;
		await tick();
		choices?.querySelector('button')?.focus();
	}
</script>

<!--
	@component
	"Confirm it is you": the dialog that a sensitive action opens when the server
	answers it with step_up_required. The person confirms with a passkey or with a code
	that is mailed to their own address, and `confirm()` then resolves with true, so
	that the page sends the action again. Without a passkey on the account, or in a
	browser that has none, only the code is offered. The server keeps the proof, bound
	to the session, for ten minutes.
-->
<dialog
	bind:this={dialog}
	aria-labelledby="stepup-title"
	aria-describedby="stepup-intro"
	onclose={closed}
	class="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-sheet border-2 border-line bg-surface-raised p-6 text-ink shadow-xl"
>
	<h2 id="stepup-title" class="text-heading">{m.stepup_title()}</h2>
	<p id="stepup-intro" class="mt-2 max-w-prose text-ink-muted">
		{m.stepup_intro({ minutes: STEP_UP_MINUTES })}
	</p>

	<div class={notice === null ? '' : 'mt-4'}>
		<div role="status">
			{#if notice?.kind === 'info'}
				<p class={noticeClass}>
					<span class={markerClass} aria-hidden="true">i</span>
					<span class="[overflow-wrap:anywhere]">{notice.text}</span>
				</p>
			{/if}
		</div>
		<div role="alert">
			{#if notice?.kind === 'error'}
				<p class={noticeClass}>
					<span class={markerClass} aria-hidden="true">!</span>
					<span>{notice.text}</span>
				</p>
			{/if}
		</div>
	</div>

	{#if step === 'choose'}
		<div bind:this={choices} class="mt-4 grid gap-4">
			{#if offerPasskey}
				<Button disabled={busy !== null} onclick={withPasskey} autofocus>
					{busy === 'passkey' ? m.stepup_passkey_waiting() : m.stepup_passkey()}
				</Button>
			{/if}
			<Button
				variant={offerPasskey ? 'secondary' : 'primary'}
				disabled={!hydrated.current || busy !== null}
				onclick={sendCode}
				autofocus={!offerPasskey}
			>
				{busy === 'sending' ? m.stepup_code_sending() : m.stepup_code_request()}
			</Button>
			<Button variant="quiet" disabled={busy === 'passkey'} onclick={() => finish(false)}>
				{m.stepup_cancel()}
			</Button>
		</div>
	{:else}
		<form novalidate onsubmit={checkCode} class="mt-4 grid gap-4">
			<div class="grid gap-1.5">
				<label for="stepup-code" class="font-medium">{m.stepup_code_label()}</label>
				<input
					id="stepup-code"
					name="code"
					type="text"
					inputmode="numeric"
					autocomplete="one-time-code"
					maxlength="6"
					class={fieldClass}
					bind:this={codeInput}
					value={code}
					oninput={keepDigits}
					readonly={busy !== null}
					disabled={spent}
				/>
			</div>
			<Button type="submit" disabled={busy !== null || spent}>
				{busy === 'checking' ? m.stepup_code_checking() : m.stepup_code_submit()}
			</Button>
			<Button variant="secondary" disabled={busy !== null} onclick={resend}>
				{m.stepup_code_resend()}
			</Button>
			<div class="flex flex-wrap gap-3">
				<Button variant="quiet" disabled={busy !== null} onclick={back}>{m.stepup_back()}</Button>
				<Button variant="quiet" onclick={() => finish(false)}>{m.stepup_cancel()}</Button>
			</div>
		</form>
	{/if}
</dialog>

<style>
	dialog::backdrop {
		background-color: color-mix(in srgb, var(--ink) 45%, transparent);
	}
</style>
