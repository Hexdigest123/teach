<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import Alert from '../Alert.svelte';
	import Button from '../Button.svelte';
	import Dialog from '../Dialog.svelte';
	import Field from '../Field.svelte';
	import RadioGroup from '../RadioGroup.svelte';
	import Textarea from '../Textarea.svelte';

	interface Props {
		courseId: string;
		/** The answer the report is about: it names the task, and an appeal disputes its verdict. */
		attemptId: string;
	}

	let { courseId, attemptId }: Props = $props();

	type Phase = 'idle' | 'sending' | 'sent' | 'failed';

	let open = $state(false);
	let kind = $state('verdict_appeal');
	let note = $state('');
	let phase = $state<Phase>('idle');
	let refused = $state<string | null>(null);

	const options = $derived([
		{ value: 'verdict_appeal', label: m.flag_kind_verdict_appeal() },
		{ value: 'wrong_answer', label: m.flag_kind_wrong_answer() },
		{ value: 'ambiguous', label: m.flag_kind_ambiguous() },
		{ value: 'off_topic', label: m.flag_kind_off_topic() },
		{ value: 'other', label: m.flag_kind_other() }
	]);

	async function send() {
		phase = 'sending';
		refused = null;
		try {
			const response = await fetch(`/courses/${courseId}/flag`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({ attemptId, kind, ...(note.trim() ? { note: note.trim() } : {}) })
			});
			if (response.status === 429) refused = m.flag_too_many();
			else if (response.status === 409) refused = m.flag_no_verdict();
			phase = response.ok ? 'sent' : 'failed';
			if (response.ok) open = false;
		} catch {
			phase = 'failed';
		}
	}
</script>

<!--
	@component
	"Report a problem" under a verdict: the learner says that the verdict is wrong (an appeal,
	which reaches the course editors with the answer attached), or that the task is unclear, its
	key wrong or off topic. One report per kind and answer; sending it twice changes nothing.
-->
<div class="flag">
	{#if phase === 'sent'}
		<Alert tone="success">{m.flag_sent()}</Alert>
	{:else}
		<Button variant="quiet" size="dense" icon="flag" onclick={() => (open = true)}>
			{m.flag_open()}
		</Button>
	{/if}
</div>

<Dialog
	bind:open
	size="regular"
	title={m.flag_title()}
	confirmLabel={m.flag_send()}
	cancelLabel={m.flag_cancel()}
	busy={phase === 'sending'}
	initialFocus="content"
	onconfirm={send}
>
	<div class="grid gap-4">
		<RadioGroup legend={m.flag_kind()} name="kind" bind:value={kind} {options} />
		<Field label={m.flag_note()}>
			<Textarea bind:value={note} rows={3} maxlength={1000} />
		</Field>
		{#if phase === 'failed'}
			<Alert tone="error">{refused ?? m.flag_failed()}</Alert>
		{/if}
	</div>
</Dialog>
