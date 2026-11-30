import { expect, type Locator, type Page } from '@playwright/test';

/**
 * The menus and the listbox of the interface are our own components, not the
 * browser's: a test opens them and clicks what it wants, as a person does.
 */

/** The button of the account menu in the header, which also names the person. */
export const accountButton = (page: Page): Locator =>
	page.locator('header').getByRole('button', { name: /^(Konto|Account)(:|$)/ });

/** Opens the account menu and returns it. */
export async function openAccountMenu(page: Page): Promise<Locator> {
	await accountButton(page).click();
	const menu = page.getByRole('menu', { name: /^(Konto|Account)$/ });
	await expect(menu).toBeVisible();
	return menu;
}

/** Signs out by the entry in the account menu. */
export async function signOutByMenu(page: Page): Promise<void> {
	const menu = await openAccountMenu(page);
	await menu.getByRole('menuitem', { name: /^(Abmelden|Sign out)$/ }).click();
}

/** Opens the menu of the button with this name and clicks one of its entries. */
export async function pickFromMenu(
	scope: Page | Locator,
	menu: string | RegExp,
	entry: string
): Promise<void> {
	const name = typeof menu === 'string' ? new RegExp(`^${menu}(:|$)`) : menu;
	await scope.getByRole('button', { name }).click();
	const list = scope.getByRole('menu', { name: typeof menu === 'string' ? menu : undefined });
	await list.getByText(entry, { exact: true }).click();
}

/** Opens the listbox of a field and clicks one of its options. */
export async function chooseOption(
	scope: Page | Locator,
	label: string,
	option: string
): Promise<void> {
	await scope.getByRole('combobox', { name: label, exact: true }).click();
	await scope.getByRole('option', { name: option, exact: true }).click();
}

/** The language switch of the header shows this language. */
export const languageIs = (scope: Page | Locator, language: string): Locator =>
	scope.getByRole('button', { name: new RegExp(`^(Sprache|Language): ${language}$`) });

/** The colour scheme switch of the header shows this choice. */
export const themeIs = (scope: Page | Locator, choice: string): Locator =>
	scope.getByRole('button', { name: new RegExp(`^(Farbschema|Colour scheme): ${choice}$`) });
