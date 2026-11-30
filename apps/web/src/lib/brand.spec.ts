import { describe, expect, it } from 'vitest';
import { brandName, pageTitle } from './brand';

describe('pageTitle', () => {
	it('puts the page first and the product after it', () => {
		expect(pageTitle('Einladungen')).toBe(`Einladungen · ${brandName}`);
	});
});
