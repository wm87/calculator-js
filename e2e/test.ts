import { expect, test as base, type Page } from '@playwright/test';

/** Jeder Test schlägt fehl, wenn die Seite Fehler oder CSP-Verstöße meldet. */
export const test = base.extend<{ page: Page }>({
    page: async ({ page }, use) => {
        const problems: string[] = [];
        page.on('pageerror', (error) => problems.push(error.message));
        page.on('console', (message) => {
            if (message.type() === 'error') problems.push(message.text());
        });
        await page.goto('/');
        await use(page);
        expect(problems).toEqual([]);
    },
});

export const openTab = (page: Page, name: string) => page.getByRole('tab', { name }).click();
