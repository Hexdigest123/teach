import type { ActionResult, SubmitFunction } from '$app/forms';
import { isStepUpRequired } from './step-up.ts';

/** The part of StepUpDialog that a page uses. */
export interface StepUpAsker {
	confirm: () => Promise<boolean>;
}

/** What an enhanced form hands over once the server has answered. */
export interface AfterSubmit {
	result: ActionResult;
	update: (options?: { reset?: boolean; invalidateAll?: boolean }) => Promise<void>;
	formElement: HTMLFormElement;
}

/**
 * The submit handler of a form whose action needs the step-up check. When the server answers
 * that the person has to confirm it is them, the dialog opens and, once they did, the same
 * form is sent again; the server then finds the confirmation. Anything else goes to `after`.
 * `busy` is told when the form goes out and when its answer is dealt with.
 */
export function submitWithStepUp(options: {
	asker: () => StepUpAsker | undefined;
	busy?: (busy: boolean) => void;
	after: (result: AfterSubmit) => Promise<void> | void;
}): SubmitFunction {
	return ({ formElement }) => {
		options.busy?.(true);
		return async (answer: AfterSubmit) => {
			if (answer.result.type === 'error' && isStepUpRequired(answer.result.error)) {
				options.busy?.(false);
				if (await options.asker()?.confirm()) formElement.requestSubmit();
				return;
			}
			try {
				await options.after(answer);
			} finally {
				options.busy?.(false);
			}
		};
	};
}
