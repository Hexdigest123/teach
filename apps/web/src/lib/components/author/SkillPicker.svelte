<script lang="ts">
	import Checkbox from '#lib/components/Checkbox.svelte';
	import Field from '#lib/components/Field.svelte';
	import Select from '#lib/components/Select.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { problemOf, type FormResult } from './problems.ts';

	interface Props {
		skills: { id: string; name: string; slug: string }[];
		primary: string;
		secondary: string[];
		form?: FormResult | null;
	}

	let { skills, primary, secondary, form = null }: Props = $props();

	const options = $derived([
		{ value: '', label: m.author_skill_none() },
		...skills.map((skill) => ({ value: skill.id, label: skill.name }))
	]);
</script>

<div class="grid gap-4">
	<Field label={m.author_field_primary_skill()} error={problemOf(form, 'primarySkill')}>
		<Select name="primarySkill" size="dense" {options} value={primary} />
	</Field>
	{#if skills.length > 1}
		<fieldset class="grid gap-2">
			<legend class="mb-1 font-medium">{m.author_field_secondary_skills()}</legend>
			{#each skills as skill (skill.id)}
				<Checkbox
					size="dense"
					name="secondarySkill"
					value={skill.id}
					label={skill.name}
					checked={secondary.includes(skill.id)}
				/>
			{/each}
		</fieldset>
	{/if}
</div>
