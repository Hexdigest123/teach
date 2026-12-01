import { inArray } from 'drizzle-orm';
import type { Executor } from '../client';
import { misconception } from '../schema';

/** The names of misconceptions by id, retired ones included: a recorded answer keeps its name. */
export async function listMisconceptionLabels(
	db: Executor,
	ids: readonly string[]
): Promise<Map<string, string>> {
	const unique = [...new Set(ids)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
	if (unique.length === 0) return new Map();
	const rows = await db
		.select({ id: misconception.id, label: misconception.label })
		.from(misconception)
		.where(inArray(misconception.id, unique));
	return new Map(rows.map((row) => [row.id, row.label]));
}
