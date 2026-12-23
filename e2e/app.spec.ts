import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { expectAccessible, openTab, settle, test } from './test.ts';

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

test('zeigt die Funktionswerte an der Stelle x vollständig', async ({ page, isMobile }) => {
    await page.setViewportSize(
        isMobile ? { width: 320, height: 568 } : { width: 768, height: 1024 },
    );
    await plot(page, 'sin(x); x^2/20; cos(x)');
    await page.getByLabel('x=').fill('-3.27');
    const values = page.locator('[data-plot-inspect-out]');
    await expect(values).toContainText('f3(-3.27)=');

    const { cut, graph } = await values.evaluate((output) => {
        const range = document.createRange();
        range.selectNodeContents(output);
        const text = range.getBoundingClientRect();
        const frame = output.parentElement?.getBoundingClientRect();
        const canvas = document.querySelector('#plot-canvas')?.getBoundingClientRect();
        return {
            cut: frame === undefined || text.right > frame.right || text.bottom > frame.bottom,
            graph: canvas?.height ?? 0,
        };
    });
    expect(cut).toBe(false);
    expect(graph).toBeGreaterThan(80);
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

test('öffnet jeden Modus über seinen Direktlink', async ({ page }) => {
    for (const [address, tab] of [
        ['#mat', 'MAT'],
        ['#plot', 'PLOT'],
        ['#ana', 'ANA'],
        ['#frac', 'FRAC'],
    ] as const) {
        await page.goto(`/${address}`);
        await page.reload();
        await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('#submenu')).toBeVisible();
        expect(new URL(page.url()).hash).toBe(address);
    }
});

test('passt bei jeder Fensterhöhe vollständig ins Fenster', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Fenstergrößen am Desktop');
    for (const height of [600, 720, 820, 821, 860, 900, 1000]) {
        await page.setViewportSize({ width: 1000, height });
        for (const tab of ['STD', 'MAT', 'BIN', 'PLOT', 'ANA', 'TRIG', 'CONV', 'FRAC']) {
            await openTab(page, tab);
            const bottom = await page
                .locator('#execute')
                .evaluate((key) => key.getBoundingClientRect().bottom);
            expect(bottom, `${tab} bei ${height} px`).toBeLessThanOrEqual(height);
        }
    }
});

test('schneidet im Untermenü keine Taste ab', async ({ page, isMobile }) => {
    const sizes = isMobile
        ? [
              [320, 568],
              [375, 667],
              [412, 839],
          ]
        : [
              [521, 600],
              [1000, 720],
              [1000, 900],
          ];
    for (const [width = 0, height = 0] of sizes) {
        await page.setViewportSize({ width, height });
        const modes = await page
            .getByRole('tablist', { name: 'Modi' })
            .getByRole('tab')
            .evaluateAll((tabs) =>
                tabs
                    .filter((tab) => tab.scrollWidth > tab.clientWidth)
                    .map((tab) => tab.textContent.trim()),
            );
        expect(modes, `Modi bei ${width} px`).toEqual([]);
        for (const tab of ['MAT', 'BIN', 'PLOT', 'ANA', 'TRIG', 'FRAC']) {
            await openTab(page, tab);
            const menu = page.locator('#submenu');
            await expect(menu.getByRole('button').first()).toBeVisible();
            const clipped = await menu.evaluate((element) => {
                const { bottom } = element.getBoundingClientRect();
                return [...element.querySelectorAll('button')]
                    .filter(
                        (key) =>
                            key.getBoundingClientRect().bottom > bottom ||
                            key.scrollWidth > key.clientWidth,
                    )
                    .map((key) => key.textContent);
            });
            expect(clipped, `${tab} bei ${width} × ${height} px`).toEqual([]);
        }
    }
});

test('lässt sich aus- und wieder einschalten', async ({ page }) => {
    await plot(page, 'x');
    await page.locator('#power').click();
    await expect(page.locator('#off')).toBeVisible();
    await expect(page.locator('#submenu')).toBeHidden();
    await page.locator('#power').click();
    await expect(page.getByRole('log')).toBeVisible();
});

/** Bringt jeden Modus in einen Zustand, der möglichst viele Elemente zeigt. */
const populate: Readonly<Record<string, (page: Page) => Promise<void>>> = {
    STD: async (page) => {
        for (const expression of ['1+1', '1÷0']) {
            await page.locator('#display').fill(expression);
            await page.locator('#execute').click();
        }
    },
    MAT: async (page) => {
        for (const operation of ['eigen', 'inverse']) {
            await page.locator(`[data-matrix-operation="${operation}"]`).click();
        }
        for (const details of await page.locator('#view1 summary').all()) await details.click();
    },
    BIN: (page) => page.locator('#display').fill('182'),
    PLOT: async (page) => {
        await plot(page, 'x^3-x');
        await page.locator('[data-plot-analyse]').click();
    },
    TRIG: (page) => page.locator('#display').fill('tan(90)'),
    CONV: (page) => page.locator('[data-conv-swap]').click(),
    FRAC: async (page) => {
        await page.locator('#fractal-canvas[aria-busy="false"]').waitFor();
        await page.getByRole('button', { name: 'Julia wählen' }).click();
    },
};

test.describe('Barrierefreiheit', () => {
    for (const theme of ['dark', 'light'] as const) {
        test(`leerer Verlauf ist lesbar (${theme})`, async ({ page }) => {
            if (theme === 'light') await page.locator('#theme-toggle').click();
            await settle(page);
            const { violations } = await new AxeBuilder({ page })
                .withRules(['color-contrast'])
                .analyze();
            expect(violations).toEqual([]);
        });

        for (const [tab, prepare] of Object.entries(populate)) {
            test(`${tab} ist barrierefrei und passt in das Fenster (${theme})`, async ({
                page,
            }) => {
                if (theme === 'light') await page.locator('#theme-toggle').click();
                await openTab(page, tab);
                await prepare(page);
                await expectAccessible(page);
            });
        }
    }
});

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
