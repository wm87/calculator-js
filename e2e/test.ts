import AxeBuilder from '@axe-core/playwright';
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

/** Farbübergänge müssen abgeschlossen sein, sonst misst axe Zwischentöne. */
export const settle = (page: Page) =>
    page.evaluate(() => Promise.all(document.getAnimations().map(({ finished }) => finished)));

/** Prüft WCAG 2.2 AA und dass nichts seitlich aus dem Fenster ragt. */
export async function expectAccessible(page: Page): Promise<void> {
    await settle(page);
    const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
    const summary = violations.map(
        ({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target.join(' ')).join(', ')}`,
    );
    expect(summary).toEqual([]);

    const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
}
