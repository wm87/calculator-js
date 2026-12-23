import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';

/** Jeder Test schlägt fehl, wenn die Seite Fehler oder CSP-Verstöße meldet. */
const test = base.extend<{ page: Page }>({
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

const openTab = (page: Page, name: string) => page.getByRole('tab', { name }).click();
const plot = async (page: Page, expression: string) => {
    await openTab(page, 'PLOT');
    await page.getByLabel('Funktionskurve').fill(expression);
    await page.getByRole('button', { name: 'Show' }).click();
};

/** Anteil der Zeichenfläche mit annähernd dieser Farbe, in Pixeln. */
const countPixels = (page: Page, color: readonly [number, number, number]) =>
    page.locator('#plot-canvas').evaluate((canvas: HTMLCanvasElement, [r, g, b]) => {
        const data = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
        let count = 0;
        for (let i = 0; data !== undefined && i < data.length; i += 4) {
            const distance =
                Math.abs((data[i] ?? 0) - r) +
                Math.abs((data[i + 1] ?? 0) - g) +
                Math.abs((data[i + 2] ?? 0) - b);
            if (distance < 12 && (data[i + 3] ?? 0) > 200) count += 1;
        }
        return count;
    }, color);

test('rechnet über das Tastenfeld', async ({ page }) => {
    for (const key of ['7', '×', '8', '+', '2', 'Berechnen']) {
        await page.getByRole('button', { name: key, exact: true }).click();
    }
    await expect(page.getByLabel('Eingabe und Ergebnis')).toHaveValue('58');
    await expect(page.getByRole('log')).toContainText('7×8+2');
});

test('zeichnet Funktionen und Nullstellen in ihren eigenen Farben', async ({ page }) => {
    await plot(page, 'sin(x); x^2/20');
    await expect(page.locator('[data-plot-inspect-out]')).toHaveText('f1(0)=0 · f2(0)=0');
    expect(await countPixels(page, [37, 99, 235])).toBeGreaterThan(100);
    expect(await countPixels(page, [225, 29, 72])).toBeGreaterThan(100);
    expect(await countPixels(page, [22, 163, 74])).toBeGreaterThan(50);
});

test('zoomt den Graphen mit dem Mausrad und setzt per Doppelklick zurück', async ({
    page,
    isMobile,
}) => {
    test.skip(isMobile, 'Mausrad gibt es nur auf dem Desktop');
    await plot(page, 'x^3');
    const canvas = page.locator('#plot-canvas');
    const image = () => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
    await canvas.hover();
    await page.mouse.move(0, 0);
    const initial = await image();
    await canvas.hover();
    await page.mouse.wheel(0, -400);
    await page.mouse.move(0, 0);
    await expect.poll(image).not.toBe(initial);
    await canvas.dblclick();
    await page.mouse.move(0, 0);
    await expect.poll(image).toBe(initial);
});

test('zeigt die Kurvendiskussion und exportiert CSV', async ({ page }) => {
    await plot(page, 'x^2-4');
    await page.locator('[data-plot-analyse]').click();
    const analysis = page.getByRole('region', { name: 'Kurvendiskussion' });
    await expect(analysis).toContainText('Globales Minimum (TP)');
    await analysis.getByRole('button', { name: '2', exact: true }).first().click();
    await expect(page.locator('[data-plot-inspect-out]')).toHaveText('f1(2)=0');

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Werte als CSV exportieren' }).click();
    expect((await download).suggestedFilename()).toBe('plot-data.csv');
});

test('schreibt mit dem Tastenfeld in das Plot-Feld und meldet Fehler', async ({ page }) => {
    await openTab(page, 'PLOT');
    await expect(page.getByLabel('Funktionskurve')).toBeVisible();
    for (const value of ['ln(', 'x', ')']) {
        await page.locator(`.btn[data-value="${value}"]`).click();
    }
    await page.locator('#execute').click();
    await expect(page.locator('[data-plot-inspect-out]')).toContainText('undef');

    for (const [source, message] of [
        ['sin(', 'nicht lesbar'],
        ['foo(x)', 'Unbekannter Name'],
        ['sqrt(-1-x^2)', 'keine reellen Werte'],
        ['', 'Bitte eine Funktion eingeben'],
    ] as const) {
        await plot(page, source);
        await expect(page.locator('[data-plot-status]')).toContainText(message);
    }
});

test('behandelt eingegebenes Markup als Text', async ({ page }) => {
    await plot(page, '"><img src=x onerror=alert(1)>');
    await openTab(page, 'STD');
    await openTab(page, 'PLOT');
    await expect(page.getByLabel('Funktionskurve')).toHaveValue('"><img src=x onerror=alert(1)>');
    await expect(page.locator('img')).toHaveCount(0);
});

test('lässt sich aus- und wieder einschalten', async ({ page }) => {
    await plot(page, 'x');
    await page.locator('#power').click();
    await expect(page.locator('#off')).toBeVisible();
    await expect(page.locator('#submenu')).toBeHidden();
    await page.locator('#power').click();
    await expect(page.getByRole('log')).toBeVisible();
});

for (const theme of ['dark', 'light'] as const) {
    test(`ist in allen Modi barrierefrei und passt in das Fenster (${theme})`, async ({ page }) => {
        if (theme === 'light') await page.locator('#theme-toggle').click();
        const empty = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
        expect(empty.violations).toEqual([]);
        for (const tab of ['STD', 'MAT', 'BIN', 'PLOT', 'TRIG', 'CONV']) {
            await openTab(page, tab);
            if (tab === 'STD') {
                await page.locator('#display').fill('1+1');
                await page.locator('#execute').click();
                await page.locator('#display').fill('1÷0');
                await page.locator('#execute').click();
            }
            if (tab === 'PLOT') {
                await plot(page, 'x^3-x');
                await page.locator('[data-plot-analyse]').click();
            }
            const { violations } = await new AxeBuilder({ page })
                .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
                .analyze();
            const summary = violations.map(
                ({ id, nodes }) =>
                    `${tab} ${id}: ${nodes.map((n) => n.target.join(' ')).join(', ')}`,
            );
            expect.soft(summary).toEqual([]);

            const overflow = await page.evaluate(
                () => document.documentElement.scrollWidth - window.innerWidth,
            );
            expect(overflow).toBeLessThanOrEqual(0);
        }
    });
}

test.describe('Startbildschirm', () => {
    test.use({ contextOptions: { reducedMotion: 'no-preference' } });

    for (const theme of ['dark', 'light'] as const) {
        test(`ist lesbar (${theme})`, async ({ page }) => {
            if (theme === 'light') {
                await page.locator('#theme-toggle').click();
                await page.reload();
            }
            const { violations } = await new AxeBuilder({ page })
                .include('#view0')
                .withRules(['color-contrast'])
                .analyze();
            // Nur aussagekräftig, solange das Intro während der Analyse sichtbar war.
            await expect(page.locator('#view0')).toBeVisible();
            expect(violations).toEqual([]);
        });
    }
});
