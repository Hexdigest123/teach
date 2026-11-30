import { ModelFailure, type ModelFailureKind, type ModelGateway } from '@teach/ingest';
import type { CallContext, Message } from '@teach/llm';
import type { Prompt } from '@teach/prompts';
import type { z } from 'zod';

/** A budget that is reached and a slot that is not set up are not cured by waiting; anything else may be. */
function failureKind(reason: string): ModelFailureKind {
	if (reason === 'budget_reached') return 'budget';
	if (
		reason === 'slot_unconfigured' ||
		reason === 'provider_disabled' ||
		reason === 'slot_misconfigured'
	)
		return 'config';
	return 'transient';
}

/** Which slot answers: the author writes, the validator checks (a second provider where configured). */
export type FactoryRole = 'author' | 'validator';

export interface Answered<T> {
	value: T;
	/** The model that answered, for the `model` column of what it wrote. */
	model: string;
}

/**
 * One structured call through the gateway, which is the only way the factory reaches a model.
 * Returns the validated value and the model's name, or throws a `ModelFailure`.
 */
export async function ask<P extends Prompt>(
	gateway: ModelGateway,
	args: { prompt: P; role: FactoryRole; messages: Message[]; context: CallContext }
): Promise<Answered<z.output<P['output']>>> {
	const result = await gateway.generateObject<z.output<P['output']>>({
		role: args.role,
		prompt: args.prompt,
		messages: args.messages,
		context: args.context
	});
	if (result.ok) return { value: result.value, model: result.model };
	throw new ModelFailure(
		failureKind(result.reason),
		result.reason,
		`The ${args.role} model failed on ${args.prompt.id}: ${result.reason}`
	);
}

export { ModelFailure };
