import { adminSlotTest, slotTestMessage } from '@teach/prompts';
import type { Failure, Gateway } from './gateway';
import type { ModelRole } from './types';

export type SlotTestResult =
	| { ok: true; model: string; latencyMs: number; costMicroUsd: number; repairRounds: number }
	| ({ ok: false } & Failure);

/**
 * The test call of the admin's slot screen: one small structured call through the slot, the
 * same path as every real call, logged like one. The word is random, so a canned answer fails.
 */
export async function testSlot(
	gateway: Gateway,
	role: ModelRole,
	context: { userId?: string | null } = {}
): Promise<SlotTestResult> {
	const word = `probe${Math.random().toString(36).slice(2, 8)}`;
	const result = await gateway.generateObject({
		role,
		prompt: adminSlotTest,
		schema: adminSlotTest.output,
		messages: [{ role: 'user', content: slotTestMessage(word) }],
		context: { userId: context.userId ?? null, entityKind: 'slot_test', entityId: role },
		maxTokens: 200
	});
	if (!result.ok) return result;
	if (!result.value.ok || result.value.echo.trim().toLowerCase() !== word) {
		return {
			ok: false,
			reason: 'invalid_output',
			issues: ['The model did not return the test word']
		};
	}
	return {
		ok: true,
		model: result.model,
		latencyMs: result.latencyMs,
		costMicroUsd: result.costMicroUsd,
		repairRounds: result.repairRounds
	};
}
