<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import Button from '#lib/components/Button.svelte';
	import Field from '#lib/components/Field.svelte';
	import Input from '#lib/components/Input.svelte';
	import Select from '#lib/components/Select.svelte';
	import { examRoleLabel, kindLabel } from '#lib/courses/labels.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { examRoles, sourceKinds, type ExamRole, type SourceKind } from '@teach/core';

	interface Props {
		documentId: string;
		kind: SourceKind;
		examRole: ExamRole | null;
	}

	let { documentId, kind, examRole }: Props = $props();

	let chosenKind = $state<string | undefined>();
	let chosenRole = $state<string | undefined>();
	const shownKind = $derived(chosenKind ?? kind);
	const shownRole = $derived(chosenRole ?? examRole ?? 'practice');

	const kindOptions = $derived(sourceKinds.map((value) => ({ value, label: kindLabel[value]() })));
	const roleOptions = $derived(
		examRoles.map((value) => ({ value, label: examRoleLabel[value]() }))
	);

	function pickKind(event: Event & { currentTarget: HTMLSelectElement }) {
		chosenKind = event.currentTarget.value;
	}

	function pickRole(event: Event & { currentTarget: HTMLSelectElement }) {
		chosenRole = event.currentTarget.value;
	}

	let saving = $state(false);
	const submit: SubmitFunction = () => {
		saving = true;
		return async ({ update }) => {
			await update({ reset: false });
			chosenKind = undefined;
			chosenRole = undefined;
			saving = false;
		};
	};
</script>

<form method="POST" action="?/classify" use:enhance={submit} class="flex flex-wrap items-end gap-2">
	<Input type="hidden" name="documentId" value={documentId} />
	<Field label={m.courses_col_kind()} labelHidden>
		<Select name="kind" size="dense" options={kindOptions} value={shownKind} onchange={pickKind} />
	</Field>
	{#if shownKind === 'exam'}
		<Field label={m.courses_col_role()} labelHidden>
			<Select
				name="examRole"
				size="dense"
				options={roleOptions}
				value={shownRole}
				onchange={pickRole}
			/>
		</Field>
	{/if}
	<Button type="submit" variant="secondary" size="dense" loading={saving}>
		{m.courses_classify_save()}
	</Button>
</form>
