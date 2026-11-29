declare const brand: unique symbol;

/**
 * HTML that the Markdown renderer on the server produced. It is the only thing
 * the RenderedContent component accepts, so text from a model, an upload or a
 * learner cannot reach the page as markup by any other path.
 */
export type SafeHtml = string & { readonly [brand]: 'SafeHtml' };
