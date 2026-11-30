/**
 * Model provider SDKs. Only packages/llm may import them: the gateway is what makes
 * budgets, the call log and the choice of provider enforceable (docs/04, principle 5).
 * Shared by eslint.config.js and apps/web/eslint.restrictions.js.
 *
 * @type {{ group: string[]; message: string }}
 */
export const providerSdks = {
	group: [
		'ai',
		'@ai-sdk/*',
		'openai',
		'openai/*',
		'@anthropic-ai/*',
		'@mistralai/*',
		'@google/genai',
		'@google/generative-ai',
		'@openrouter/*',
		'groq-sdk',
		'cohere-ai',
		'ollama',
		'langchain',
		'@langchain/*',
		'llamaindex'
	],
	message:
		'Provider SDKs are imported only inside packages/llm. Call the model through the gateway of @teach/llm, so that budgets and the call log apply.'
};
