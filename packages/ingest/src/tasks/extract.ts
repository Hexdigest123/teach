import type { CallContext } from '@teach/llm';
import { ingestExtractTasks, untrusted } from '@teach/prompts';
import { cosine, type Embedder } from '../embed';
import { askObject, type ModelGateway } from '../model';

export interface TaskPage {
	number: number;
	markdown: string;
}

export interface TaskItem {
	role: 'task' | 'solution';
	label: string;
	parentLabel: string | null;
	textMd: string;
	points: number | null;
	pageFrom: number;
	pageTo: number;
}

/** About this many characters of pages go into one call; a long document is read in windows. */
export const WINDOW_CHARACTERS = 24_000;

export function windows(pages: readonly TaskPage[], limit = WINDOW_CHARACTERS): TaskPage[][] {
	const out: TaskPage[][] = [];
	let current: TaskPage[] = [];
	let length = 0;
	for (const page of pages) {
		if (current.length > 0 && length + page.markdown.length > limit) {
			out.push(current);
			current = [];
			length = 0;
		}
		current.push(page);
		length += page.markdown.length;
	}
	if (current.length > 0) out.push(current);
	return out;
}

/**
 * Asks the author model for the tasks and the solutions of a document (docs 06, stage 4).
 * The text is a data section; the answer is checked against the schema by the gateway, and
 * page numbers outside the document are pulled back into it.
 */
export async function extractTaskItems(
	gateway: ModelGateway,
	pages: readonly TaskPage[],
	context: CallContext
): Promise<TaskItem[]> {
	if (pages.length === 0) return [];
	const first = pages[0]!.number;
	const last = pages[pages.length - 1]!.number;
	const items: TaskItem[] = [];
	for (const window of windows(pages)) {
		const text = window.map((p) => `[page ${p.number}]\n${p.markdown}`).join('\n\n');
		const value = await askObject(gateway, {
			role: 'author',
			prompt: ingestExtractTasks,
			context,
			messages: [{ role: 'user', content: untrusted('document', text) }]
		});
		for (const item of value.items) {
			const from = Math.min(Math.max(item.page_from, first), last);
			const to = Math.min(Math.max(item.page_to, from), last);
			items.push({
				role: item.role,
				label: item.label,
				parentLabel: item.parent_label,
				textMd: item.text_md.trim(),
				points: item.points,
				pageFrom: from,
				pageTo: to
			});
		}
	}
	return items.filter((item) => item.textMd !== '' && item.label.trim() !== '');
}

/** `Task 2 a)`, `2a.`, `Aufgabe 2 (a)` and `2.a` are all `2a`. */
export function normaliseLabel(label: string): string {
	return label
		.toLocaleLowerCase('de')
		.replace(
			/\b(task|tasks|solution|solutions|aufgabe|l(ö|oe)sung|exercise|problem|teil|part)\b/g,
			''
		)
		.replace(/[\s.()\-:]+/g, '')
		.trim();
}

export interface PairedTask {
	label: string;
	parentLabel: string | null;
	promptMd: string;
	solutionMd: string | null;
	points: number | null;
	pageFrom: number;
	pageTo: number;
	/** How the solution was found: by its label, or by how much the texts have in common. */
	paired: 'label' | 'similarity' | null;
}

export interface Pairing {
	tasks: PairedTask[];
	/** Solutions that no task claimed, for the list of unpaired items. */
	unpairedSolutions: TaskItem[];
}

export const SIMILARITY_FLOOR = 0.55;

/**
 * Pairs the solutions with the tasks by label first and by the content of the texts for what
 * is left (docs 06, stage 4). A solution is used once. A task without a solution stays, with
 * no solution and no pairing: it cannot anchor a template, which gate G3 will check.
 */
export async function pairTasks(
	items: readonly TaskItem[],
	embed: Embedder,
	floor = SIMILARITY_FLOOR
): Promise<Pairing> {
	const tasks = items.filter((item) => item.role === 'task');
	const solutions = items.filter((item) => item.role === 'solution');
	const claimed = new Set<number>();
	const paired: PairedTask[] = tasks.map((task) => ({
		label: task.label,
		parentLabel: task.parentLabel,
		promptMd: task.textMd,
		solutionMd: null,
		points: task.points,
		pageFrom: task.pageFrom,
		pageTo: task.pageTo,
		paired: null
	}));

	const key = (item: { label: string; parentLabel: string | null }) =>
		normaliseLabel(item.parentLabel ? `${item.parentLabel}${item.label}` : item.label);
	const plain = (item: { label: string }) => normaliseLabel(item.label);
	const prefers = (task: TaskItem, solution: TaskItem) =>
		key(task) === key(solution) || plain(task) === plain(solution);

	tasks.forEach((task, index) => {
		const found = solutions.findIndex((solution, s) => !claimed.has(s) && prefers(task, solution));
		if (found >= 0) {
			claimed.add(found);
			paired[index]!.solutionMd = solutions[found]!.textMd;
			paired[index]!.paired = 'label';
		}
	});

	const openTasks = tasks.map((_, i) => i).filter((i) => paired[i]!.solutionMd === null);
	const openSolutions = solutions.map((_, i) => i).filter((i) => !claimed.has(i));
	if (openTasks.length > 0 && openSolutions.length > 0) {
		const vectors = await embed([
			...openTasks.map((i) => tasks[i]!.textMd),
			...openSolutions.map((i) => solutions[i]!.textMd)
		]);
		const scores: { task: number; solution: number; score: number }[] = [];
		openTasks.forEach((taskIndex, a) => {
			openSolutions.forEach((solutionIndex, b) => {
				scores.push({
					task: taskIndex,
					solution: solutionIndex,
					score: cosine(vectors[a]!, vectors[openTasks.length + b]!)
				});
			});
		});
		scores.sort((x, y) => y.score - x.score);
		for (const { task, solution, score } of scores) {
			if (score < floor) break;
			if (paired[task]!.solutionMd !== null || claimed.has(solution)) continue;
			claimed.add(solution);
			paired[task]!.solutionMd = solutions[solution]!.textMd;
			paired[task]!.paired = 'similarity';
		}
	}

	return {
		tasks: paired,
		unpairedSolutions: solutions.filter((_, i) => !claimed.has(i))
	};
}
