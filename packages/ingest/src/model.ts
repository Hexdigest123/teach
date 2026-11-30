import type { CallContext, Gateway } from '@teach/llm';
import type { Prompt } from '@teach/prompts';
import type { z } from 'zod';
import type { Message } from '@teach/llm';

/** The part of the gateway the pipeline uses. Every model call of the pipeline goes through it. */
export type ModelGateway = Pick<Gateway, 'generateObject' | 'embed'>;

export type ModelFailureKind =
	/** A budget is reached: the pipeline stops in a state that resumes when the budget is raised. */
	| 'budget'
	/** The slot or the provider is not set up: nothing to retry until an admin acts. */
	| 'config'
	/** The provider failed or answered with something that did not fit: a retry may help. */
	| 'transient';

export class ModelFailure extends Error {
	readonly kind: ModelFailureKind;
	readonly reason: string;

	constructor(kind: ModelFailureKind, reason: string, message: string) {
		super(message);
		this.name = 'ModelFailure';
		this.kind = kind;
		this.reason = reason;
	}
}

export function failureKind(reason: string): ModelFailureKind {
	if (reason === 'budget_reached') return 'budget';
	if (
		reason === 'slot_unconfigured' ||
		reason === 'provider_disabled' ||
		reason === 'slot_misconfigured'
	)
		return 'config';
	return 'transient';
}

/** One structured call. Returns the validated value or throws a `ModelFailure`. */
export async function askObject<P extends Prompt>(
	gateway: ModelGateway,
	args: {
		prompt: P;
		role: 'author' | 'vision' | 'validator';
		messages: Message[];
		context: CallContext;
	}
): Promise<z.output<P['output']>> {
	const result = await gateway.generateObject<z.output<P['output']>>({
		role: args.role,
		prompt: args.prompt,
		messages: args.messages,
		context: args.context
	});
	if (result.ok) return result.value;
	throw new ModelFailure(
		failureKind(result.reason),
		result.reason,
		`The ${args.role} model failed on ${args.prompt.id}: ${result.reason}`
	);
}
