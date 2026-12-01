<script lang="ts">
	import { resolve } from '$app/paths';
	import { tick } from 'svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import Field from '#lib/components/Field.svelte';
	import Select from '#lib/components/Select.svelte';
	import { useHydrated } from '#lib/hydrated.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { answerTypes } from '@teach/core';
	import { answerTypeLabel } from './labels.ts';

	interface Props {
		courseId: string;
		/** What is made after the choice. */
		kind: 'template' | 'item';
		heading: string;
	}

	let { courseId, kind, heading }: Props = $props();

	const hydrated = useHydrated();
	const path = $derived(
		kind === 'item'
			? resolve('/courses/[id]/author/items/new', { id: courseId })
			: resolve('/courses/[id]/author/templates/new', { id: courseId })
	);
	const options = $derived(
		answerTypes.map((type) => ({ value: type, label: answerTypeLabel[type]() }))
	);

	let form = $state<HTMLFormElement | null>(null);
	let chosen = $state('math');

	// With scripts the choice leads on at once; without, the button does.
	async function lead() {
		if (!hydrated.current) return;
		await tick();
		form?.requestSubmit();
	}
</script>

<Card>
	<h2 class="text-heading">{heading}</h2>
	<form method="GET" action={path} bind:this={form} class="form-grid mt-4">
		<Field label={m.author_field_answer_type()} class="form-wide">
			<div class="flex flex-wrap gap-2">
				<div class="min-w-48 flex-1">
					<Select name="type" size="dense" {options} bind:value={chosen} onchange={lead} />
				</div>
				<Button type="submit" size="dense">{m.author_continue()}</Button>
			</div>
		</Field>
	</form>
</Card>
