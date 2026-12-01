import type { CallContext } from '@teach/llm';
import { ingestMapTasks, untrusted } from '@teach/prompts';
import { cosine, type Embedder } from '../embed';
import { askObject, type ModelGateway } from '../model';
import type { WeightMapping } from './weights';

export interface MapSkill {
	id: string;
	name: string;
	descriptionMd: string;
}

export interface MapTask {
	id: string;
	label: string;
	promptMd: string;
}

export const MAP_BATCH = 25;

export interface MappingResult {
	mappings: WeightMapping[];
	/** Tasks whose skill the model named wrongly, so the nearest skill by embedding was taken. */
	fallbacks: string[];
}

/**
 * Maps tasks to primary and secondary skills (docs 06, stage 6). The model names skills by
 * id; an id that is not in the list is dropped, and a task left without a primary skill gets
 * the skill whose text is nearest to the task's, so that every task has one: the gate of the
 * stage. The tasks of the held-out exam are mapped here like the others and shown nowhere.
 */
export async function mapTasksToSkills(
	gateway: ModelGateway,
	embed: Embedder,
	skills: readonly MapSkill[],
	tasks: readonly MapTask[],
	context: CallContext,
	onBatch?: (done: number, total: number) => Promise<void> | void
): Promise<MappingResult> {
	if (skills.length === 0 || tasks.length === 0) return { mappings: [], fallbacks: [] };
	const skillIds = new Set(skills.map((skill) => skill.id));
	const skillList = skills
		.map((skill) => `${skill.id}: ${skill.name}. ${skill.descriptionMd}`)
		.join('\n');
	const primary = new Map<string, string>();
	const secondary = new Map<string, string[]>();
	const batches = Math.ceil(tasks.length / MAP_BATCH);
	let done = 0;
	// Every group of tasks is asked at once, so that the calls share a model batch; the answers
	// are read in the order of the groups.
	const answers = await Promise.all(
		Array.from({ length: batches }, async (_, b) => {
			const batch = tasks.slice(b * MAP_BATCH, (b + 1) * MAP_BATCH);
			const value = await askObject(gateway, {
				role: 'author',
				prompt: ingestMapTasks,
				context: { ...context, entityKind: 'course' },
				messages: [
					{
						role: 'user',
						content: [
							untrusted('skills', skillList),
							untrusted('tasks', batch.map((task) => `${task.id}: ${task.promptMd}`).join('\n\n'))
						].join('\n\n')
					}
				]
			});
			done += 1;
			await onBatch?.(done, batches);
			return { ids: new Set(batch.map((task) => task.id)), value };
		})
	);
	for (const { ids, value } of answers) {
		for (const mapping of value.mappings) {
			if (!ids.has(mapping.task_id) || primary.has(mapping.task_id)) continue;
			if (skillIds.has(mapping.primary_skill_id))
				primary.set(mapping.task_id, mapping.primary_skill_id);
			secondary.set(
				mapping.task_id,
				[...new Set(mapping.secondary_skill_ids)].filter(
					(id) => skillIds.has(id) && id !== mapping.primary_skill_id
				)
			);
		}
	}

	const fallbacks: string[] = [];
	const missing = tasks.filter((task) => !primary.has(task.id));
	if (missing.length > 0) {
		const vectors = await embed([
			...skills.map((skill) => `${skill.name}. ${skill.descriptionMd}`),
			...missing.map((task) => task.promptMd)
		]);
		missing.forEach((task, index) => {
			const vector = vectors[skills.length + index]!;
			let best = 0;
			let bestScore = -Infinity;
			skills.forEach((_, s) => {
				const score = cosine(vectors[s]!, vector);
				if (score > bestScore) {
					bestScore = score;
					best = s;
				}
			});
			primary.set(task.id, skills[best]!.id);
			fallbacks.push(task.id);
		});
	}

	const mappings: WeightMapping[] = [];
	for (const task of tasks) {
		mappings.push({ taskId: task.id, skillId: primary.get(task.id)!, role: 'primary' });
		for (const skillId of secondary.get(task.id) ?? [])
			mappings.push({ taskId: task.id, skillId, role: 'secondary' });
	}
	return { mappings, fallbacks };
}
