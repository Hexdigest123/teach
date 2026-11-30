import {
	misconception,
	skill,
	skillEdge,
	sourceTaskSkill,
	type Db,
	type Executor,
	type Tx
} from '@teach/db';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { DraftMisconception } from './draft';
import { canonicalEdge } from './ops';
import type { EditResult, Graph, GraphEdge, GraphSkill } from './types';

const edgeKey = (edge: Pick<GraphEdge, 'from' | 'to' | 'type'>): string =>
	`${edge.from}|${edge.to}|${edge.type}`;

/** The graph of a course as the edit operations work on it: every skill, retired ones included. */
export async function loadGraph(db: Executor, courseId: string): Promise<Graph> {
	const skills = await db
		.select()
		.from(skill)
		.where(eq(skill.courseId, courseId))
		.orderBy(asc(skill.slug));
	const edges = await db
		.select()
		.from(skillEdge)
		.where(eq(skillEdge.courseId, courseId))
		.orderBy(asc(skillEdge.createdAt), asc(skillEdge.id));
	return {
		skills: skills.map((row): GraphSkill => ({
			id: row.id,
			slug: row.slug,
			name: row.name,
			descriptionMd: row.descriptionMd,
			kind: row.kind,
			targetLevel: row.targetLevel,
			status: row.status,
			chunkIds: row.origin.chunk_ids
		})),
		edges: edges.map((row) => ({
			from: row.fromSkillId,
			to: row.toSkillId,
			type: row.type as GraphEdge['type'],
			rationale: row.rationale
		}))
	};
}

/**
 * Writes the difference between two graphs of one course. Skills that are gone are deleted
 * (their edges, task mappings and misconceptions go with them: `moveSkillData` runs first on a
 * merge). An edge is `approved` when both its skills are.
 */
export async function saveGraph(
	tx: Tx,
	courseId: string,
	before: Graph,
	after: Graph,
	promptVersion?: string
): Promise<void> {
	const was = new Map(before.skills.map((s) => [s.id, s]));
	const now = new Map(after.skills.map((s) => [s.id, s]));

	const gone = [...was.keys()].filter((id) => !now.has(id));
	if (gone.length > 0) await tx.delete(skill).where(inArray(skill.id, gone));

	for (const next of after.skills) {
		const previous = was.get(next.id);
		const origin = { schema_version: 1, chunk_ids: next.chunkIds };
		if (!previous) {
			await tx.insert(skill).values({
				id: next.id,
				courseId,
				slug: next.slug,
				name: next.name,
				descriptionMd: next.descriptionMd,
				kind: next.kind,
				targetLevel: next.targetLevel,
				status: next.status,
				origin,
				promptVersion: promptVersion ?? null
			});
			continue;
		}
		const same =
			previous.name === next.name &&
			previous.descriptionMd === next.descriptionMd &&
			previous.kind === next.kind &&
			previous.targetLevel === next.targetLevel &&
			previous.status === next.status &&
			JSON.stringify(previous.chunkIds) === JSON.stringify(next.chunkIds);
		if (same) continue;
		await tx
			.update(skill)
			.set({
				name: next.name,
				descriptionMd: next.descriptionMd,
				kind: next.kind,
				targetLevel: next.targetLevel,
				status: next.status,
				origin,
				updatedAt: sql`now()`
			})
			.where(eq(skill.id, next.id));
	}

	const oldEdges = new Map(before.edges.map((e) => [edgeKey(e), e]));
	const newEdges = new Map(after.edges.map((e) => [edgeKey(e), e]));
	for (const [key, edge] of oldEdges) {
		if (newEdges.has(key) || gone.includes(edge.from) || gone.includes(edge.to)) continue;
		await tx
			.delete(skillEdge)
			.where(
				and(
					eq(skillEdge.fromSkillId, edge.from),
					eq(skillEdge.toSkillId, edge.to),
					eq(skillEdge.type, edge.type)
				)
			);
	}
	for (const [key, edge] of newEdges) {
		const previous = oldEdges.get(key);
		if (previous === undefined) {
			await tx.insert(skillEdge).values({
				courseId,
				fromSkillId: edge.from,
				toSkillId: edge.to,
				type: edge.type,
				rationale: edge.rationale
			});
		} else if (previous.rationale !== edge.rationale) {
			await tx
				.update(skillEdge)
				.set({ rationale: edge.rationale, updatedAt: sql`now()` })
				.where(
					and(
						eq(skillEdge.fromSkillId, edge.from),
						eq(skillEdge.toSkillId, edge.to),
						eq(skillEdge.type, edge.type)
					)
				);
		}
	}
	const approved = after.skills.filter((s) => s.status === 'approved').map((s) => s.id);
	await tx
		.update(skillEdge)
		.set({ status: 'draft' })
		.where(and(eq(skillEdge.courseId, courseId), eq(skillEdge.status, 'approved')));
	if (approved.length > 0)
		await tx
			.update(skillEdge)
			.set({ status: 'approved' })
			.where(
				and(
					eq(skillEdge.courseId, courseId),
					inArray(skillEdge.fromSkillId, approved),
					inArray(skillEdge.toSkillId, approved)
				)
			);
}

/** One graph edit at a time per course: a lock that lasts until the transaction ends. */
export async function lockGraph(tx: Tx, courseId: string): Promise<void> {
	await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`graph:${courseId}`}, 0))`);
}

/**
 * Applies one edit of the pure edit functions to the stored graph of a course. Under the
 * course's advisory lock it loads the graph, runs the edit, and writes only what the edit
 * returned; an edit that is refused (a cycle, a name taken) changes nothing. The review screens
 * call this with `renameSkill`, `mergeSkills`, `splitSkill`, `addEdge`, `removeEdge`,
 * `deleteSkill`, `approveSkills` or `approveAll`, partly applied. The caller has checked that
 * the person may edit the course.
 */
export async function applyGraphEdit(
	db: Db,
	courseId: string,
	edit: (graph: Graph) => EditResult,
	options: { onRemoved?: (tx: Tx, graph: Graph, after: Graph) => Promise<void> } = {}
): Promise<EditResult> {
	return db.transaction(async (tx) => {
		await lockGraph(tx, courseId);
		const before = await loadGraph(tx, courseId);
		const result = edit(before);
		if (!result.ok) return result;
		await options.onRemoved?.(tx, before, result.graph);
		await saveGraph(tx, courseId, before, result.graph);
		return result;
	});
}

/**
 * Moves what hangs on the skills that a merge removes onto the skill that is kept: the tasks
 * that were mapped to them, their misconceptions (as many as fit; the rest are retired) and
 * their exam weight. Call it as `onRemoved` of `applyGraphEdit` for `mergeSkills`.
 */
export function moveSkillDataOnMerge(keepId: string) {
	return async (tx: Tx, before: Graph, after: Graph): Promise<void> => {
		const remaining = new Set(after.skills.map((s) => s.id));
		const dropped = before.skills.map((s) => s.id).filter((id) => !remaining.has(id));
		if (dropped.length === 0) return;
		const rows = await tx
			.select()
			.from(sourceTaskSkill)
			.where(inArray(sourceTaskSkill.skillId, [keepId, ...dropped]));
		const keptTasks = new Set(
			rows.filter((row) => row.skillId === keepId).map((row) => row.sourceTaskId)
		);
		for (const row of rows.filter((r) => dropped.includes(r.skillId))) {
			if (keptTasks.has(row.sourceTaskId)) continue;
			keptTasks.add(row.sourceTaskId);
			await tx
				.update(sourceTaskSkill)
				.set({ skillId: keepId })
				.where(
					and(
						eq(sourceTaskSkill.sourceTaskId, row.sourceTaskId),
						eq(sourceTaskSkill.skillId, row.skillId)
					)
				);
		}
		const [weights] = await tx
			.select({ total: sql<number>`coalesce(sum(${skill.examWeight}), 0)` })
			.from(skill)
			.where(inArray(skill.id, [keepId, ...dropped]));
		await tx
			.update(skill)
			.set({ examWeight: Math.min(1, Number(weights?.total ?? 0)) })
			.where(eq(skill.id, keepId));
		const active = await tx
			.select({ id: misconception.id })
			.from(misconception)
			.where(and(eq(misconception.skillId, keepId), ne(misconception.status, 'retired')));
		let room = Math.max(0, 5 - active.length);
		const moving = await tx
			.select()
			.from(misconception)
			.where(inArray(misconception.skillId, dropped));
		for (const row of moving) {
			const keep = row.status !== 'retired' && room > 0;
			if (keep) room -= 1;
			await tx
				.update(misconception)
				.set({ skillId: keepId, status: keep || row.status === 'retired' ? row.status : 'retired' })
				.where(eq(misconception.id, row.id));
		}
	};
}

/** Stores the misconceptions of a draft. At most five are active per skill. */
export async function saveMisconceptions(
	tx: Tx,
	items: readonly DraftMisconception[]
): Promise<void> {
	const perSkill = new Map<string, number>();
	for (const item of items) {
		const count = perSkill.get(item.skillId) ?? 0;
		if (count >= 5) continue;
		perSkill.set(item.skillId, count + 1);
		await tx.insert(misconception).values({
			skillId: item.skillId,
			label: item.label,
			descriptionMd: item.descriptionMd
		});
	}
}

export { canonicalEdge };

/** Time-ordered identifiers from the database, so that new skills get the same kind of key as every row. */
export async function newUuids(db: Executor, count: number): Promise<string[]> {
	const result = await db.execute<{ id: string }>(
		sql`select uuidv7()::text as id from generate_series(1, ${count})`
	);
	return result.rows.map((row) => row.id);
}

/** Hands out the given identifiers one by one. */
export function idSource(ids: string[]): () => string {
	let next = 0;
	return () => {
		const id = ids[next];
		next += 1;
		if (id === undefined) throw new Error('Out of prepared identifiers');
		return id;
	};
}
