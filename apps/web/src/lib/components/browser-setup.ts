// The styles of the app, so that a component in a test looks and hides what it does in the app.
import '../../routes/layout.css';

// Every file of the browser tests runs on one origin, so a cookie that a test leaves is seen by
// the files that run after it, in whatever order the run puts them. The language is such a
// cookie: a test that sets German would turn the English labels of other files into German.
// Each test starts, and ends, with the language that the browser itself has.
import { afterEach, beforeEach } from 'vitest';
import { cookieName } from '../../lib/paraglide/runtime.js';

const forgetLocale = () => {
	document.cookie = `${cookieName}=; path=/; max-age=0`;
};
beforeEach(forgetLocale);
afterEach(forgetLocale);
