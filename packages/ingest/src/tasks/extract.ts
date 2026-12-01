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
	// The windows are read at once, so that their calls share a batch; their items keep the
	// order of the document.
	const answers = await Promise.all(
		windows(pages).map((window) =>
			askObject(gateway, {
				role: 'author',
				prompt: ingestExtractTasks,
				context,
				messages: [
					{
						role: 'user',
						content: untrusted(
							'document',
							window.map((p) => `[page ${p.number}]\n${p.markdown}`).join('\n\n')
						)
					}
				]
			})
		)
	);
	for (const value of answers) {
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

	for (const [index, task] of tasks.entries()) {
		const candidates = solutions
			.map((solution, s) => ({ solution, s }))
			.filter(({ solution, s }) => !claimed.has(s) && prefers(task, solution));
		if (candidates.length === 0) continue;
		let chosen = candidates[0]!;
		if (candidates.length > 1) {
			// The same label in several documents: the solution that says most alike wins.
			const vectors = await embed([task.textMd, ...candidates.map((c) => c.solution.textMd)]);
			let best = -Infinity;
			candidates.forEach((candidate, c) => {
				const score = cosine(vectors[0]!, vectors[c + 1]!);
				if (score > best) {
					best = score;
					chosen = candidate;
				}
			});
		}
		claimed.add(chosen.s);
		paired[index]!.solutionMd = chosen.solution.textMd;
		paired[index]!.paired = 'label';
	}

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

export interface PairingInput {
	id: string;
	documentId: string;
	documentKind: string;
	role: 'task' | 'solution';
	label: string;
	parentLabel: string | null;
	text: string;
	points: number | null;
	pageFrom: number;
	pageTo: number;
}

/**
 * Pairs a whole course. A solution is given to a task of the same document (an exam with its
 * solutions in it), or, when it stands in a document of its own, to a task of a worksheet. An
 * exam's tasks are never paired with the solutions of a worksheet: the label 1 means two
 * things there. Returns, for every task row, its solution or none.
 */
export async function pairCourse(
	rows: readonly PairingInput[],
	embed: Embedder
): Promise<{ taskId: string; solutionMd: string | null; paired: 'label' | 'similarity' | null }[]> {
	const toItem = (row: PairingInput): TaskItem => ({
		role: row.role,
		label: row.label,
		parentLabel: row.parentLabel,
		textMd: row.text,
		points: row.points,
		pageFrom: row.pageFrom,
		pageTo: row.pageTo
	});
	const result = new Map<
		string,
		{ solutionMd: string | null; paired: 'label' | 'similarity' | null }
	>();
	const tasks = rows.filter((row) => row.role === 'task');
	for (const task of tasks) result.set(task.id, { solutionMd: null, paired: null });

	const groups: { tasks: PairingInput[]; solutions: PairingInput[] }[] = [];
	const documents = [...new Set(rows.map((row) => row.documentId))];
	for (const documentId of documents) {
		const inDocument = rows.filter((row) => row.documentId === documentId);
		if (
			inDocument.some((row) => row.role === 'solution') &&
			inDocument.some((row) => row.role === 'task')
		)
			groups.push({
				tasks: inDocument.filter((row) => row.role === 'task'),
				solutions: inDocument.filter((row) => row.role === 'solution')
			});
	}
	const inGroup = new Set(groups.flatMap((g) => [...g.tasks, ...g.solutions].map((row) => row.id)));
	groups.push({
		tasks: rows.filter(
			(row) => row.role === 'task' && row.documentKind === 'sheet' && !inGroup.has(row.id)
		),
		solutions: rows.filter((row) => row.role === 'solution' && !inGroup.has(row.id))
	});

	for (const group of groups) {
		if (group.tasks.length === 0 || group.solutions.length === 0) continue;
		const pairing = await pairTasks([...group.tasks, ...group.solutions].map(toItem), embed);
		// `pairTasks` returns the tasks in the order it was given them.
		group.tasks.forEach((task, index) => {
			const found = pairing.tasks[index]!;
			result.set(task.id, { solutionMd: found.solutionMd, paired: found.paired });
		});
	}
	return tasks.map((task) => ({ taskId: task.id, ...result.get(task.id)! }));
}
