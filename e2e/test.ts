import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';

/**
 * Andere Betriebssysteme haben breitere Schriften. E2E_FONTS ahmt sie nach, etwa die von Linux mit
 * E2E_FONTS="Verdana; Lucida Console; Times New Roman": für Text, Ziffern und Tasten, Formeln.
 */
const [sans = '', mono = '', math = ''] = (process.env['E2E_FONTS'] ?? '')
    .split(';')
    .map((name) => name.trim());

/** Für jede Seite, die ein Test nicht als `page` bekommt, sondern über `browser` selbst öffnet */
export async function useFonts(target: BrowserContext | Page): Promise<void> {
    const fonts = { '--font-sans': sans, '--font-mono': mono, '--font-math': math };
    await target.addInitScript((names) => {
        const apply = (): void => {
            for (const [token, name] of Object.entries(names)) {
                if (name !== '') document.documentElement.style.setProperty(token, `"${name}"`);
            }
        };
        document.addEventListener('readystatechange', apply, { once: true });
    }, fonts);
}

/** Jeder Test schlägt fehl, wenn die Seite Fehler oder CSP-Verstöße meldet. */
export const test = base.extend<{ page: Page }>({
    context: async ({ context }, use) => {
        await useFonts(context);
        await use(context);
    },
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

/** Schriftgröße, wie sie der Browser vorgibt; alle Maße in rem wachsen mit. */
export const enlargeText = (page: Page, percent: number): Promise<void> =>
    page.evaluate((size) => {
        document.documentElement.style.fontSize = `${size}%`;
    }, percent);

/**
 * Auswahlfelder, die ihren Wert abschneiden. Von „km – Kilometer“ zählt das Zeichen, das die
 * Einheit schon eindeutig nennt.
 */
export const cutChoices = (page: Page): Promise<string[]> =>
    page.locator('main').evaluate((main) => {
        const pen = document.createElement('canvas').getContext('2d');
        if (pen === null) throw new Error('Text lässt sich hier nicht messen');
        return [...main.querySelectorAll('select')].flatMap((select) => {
            const [text = ''] = (select.selectedOptions[0]?.text ?? '').split(' – ');
            if (!select.checkVisibility()) return [];
            const { font, fontSize, paddingLeft, paddingRight } = getComputedStyle(select);
            pen.font = font;
            const arrow = 1.3 * parseFloat(fontSize);
            const used = parseFloat(paddingLeft) + parseFloat(paddingRight) + arrow;
            return pen.measureText(text).width > select.clientWidth - used + 1 ? [text] : [];
        });
    });

/** Farbübergänge müssen abgeschlossen sein, sonst misst axe Zwischentöne. */
export const settle = (page: Page) =>
    page.evaluate(() => Promise.all(document.getAnimations().map(({ finished }) => finished)));

/** Kleinste Kantenlänge eines Bedienelements in Pixeln (WCAG 2.2, 2.5.8, ohne Ausnahmen). */
const MIN_TARGET_SIZE = 24;

/** Prüft WCAG 2.2 AA, die Größe der Bedienelemente und dass nichts seitlich herausragt. */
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

    const tooSmall = await page.locator('main').evaluate(
        (main, size) =>
            [...main.querySelectorAll('button, input, select, textarea, summary')]
                .filter((control) => control.checkVisibility())
                .map((control) => ({ control, box: control.getBoundingClientRect() }))
                .filter(({ box }) => Math.min(box.width, box.height) < size)
                .map(({ control, box }) => {
                    const name = control.getAttribute('aria-label') ?? control.textContent;
                    return `${name || control.id} ${box.width} × ${box.height}`;
                }),
        MIN_TARGET_SIZE,
    );
    expect(tooSmall).toEqual([]);
}
