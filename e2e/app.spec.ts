import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { expectAccessible, openTab, settle, test } from './test.ts';

const plot = async (page: Page, expression: string) => {
    await openTab(page, 'PLOT');
    await page.getByLabel('Funktionen, durch Semikolon').fill(expression);
    await page.getByRole('button', { name: 'Zeichnen', exact: true }).click();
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
    await expect(page.getByRole('log')).toContainText(/7\s*×\s*8/);
});

test('zeichnet Funktionen und Nullstellen in ihren eigenen Farben', async ({ page }) => {
    await plot(page, 'sin(x); x^2/20');
    await expect(page.locator('#plot-canvas')).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('[data-plot-inspect-out]')).toHaveText('f1(0)=0 · f2(0)=0');
    expect(await countPixels(page, [96, 165, 250])).toBeGreaterThan(100);
    expect(await countPixels(page, [251, 113, 133])).toBeGreaterThan(100);
    expect(await countPixels(page, [74, 222, 128])).toBeGreaterThan(50);
});

test('zoomt den Graphen mit dem Mausrad und setzt per Doppelklick zurück', async ({
    page,
    isMobile,
}) => {
    test.skip(isMobile, 'Mausrad gibt es nur auf dem Desktop');
    await plot(page, 'x^3');
    const canvas = page.locator('#plot-canvas');
    await expect(canvas).toHaveAttribute('aria-busy', 'false');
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
    await page.getByRole('textbox', { name: 'Stelle x' }).fill('-3.27');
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

test('führt eine exakte Kurvendiskussion', async ({ page }) => {
    await plot(page, 'x²−3; x');
    await page.getByRole('tab', { name: 'Diskussion' }).click();
    const discussion = page.getByRole('tabpanel', { name: 'Diskussion' });
    await expect(discussion).toContainText('achsensymmetrisch zur y-Achse');
    await expect(discussion).toContainText('absolutes Minimum im Intervall');
    await expect(discussion.locator('msqrt').first()).toBeVisible();
    await expect(discussion.getByRole('heading', { name: 'Schnittpunkte' })).toBeVisible();

    await discussion.locator('[data-plot-badge="T"]').click();
    await expect(page.locator('#plot-canvas')).toBeVisible();
    await expect(page.locator('[data-plot-inspect-out]')).toHaveText('f1(0)=-3 · f2(0)=0');
});

test('speichert Werte als CSV und den Graphen als Bild', async ({ page }) => {
    await plot(page, 'x²');
    const image = page.waitForEvent('download');
    await page.getByRole('button', { name: 'PNG' }).click();
    expect((await image).suggestedFilename()).toBe('graph.png');

    await page.getByRole('tab', { name: 'Werte' }).click();
    await expect(page.getByRole('row', { name: '-10 100', exact: true })).toBeVisible();
    const table = page.waitForEvent('download');
    await page.getByRole('button', { name: 'CSV' }).click();
    expect((await table).suggestedFilename()).toBe('plot-data.csv');
});

test('zeichnet Ableitung und Tangente an der angeklickten Stelle', async ({ page }) => {
    await plot(page, 'x³/20');
    const output = page.locator('[data-plot-inspect-out]');
    await expect(output).toHaveText('f(0)=0');
    await page.getByRole('button', { name: 'Tangente' }).click();
    await page.getByRole('button', { name: 'Erste Ableitung' }).click();
    await expect(output).toHaveText('f(0)=0 · f′(0)=0');
    await expect(page.locator('#plot-canvas')).toHaveAttribute('aria-busy', 'false');
    const before = await page
        .locator('#plot-canvas')
        .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    await page.locator('#plot-canvas').click({ position: { x: 90, y: 60 } });
    await expect(page.getByRole('textbox', { name: 'Stelle x' })).not.toHaveValue('0');
    await expect
        .poll(() =>
            page
                .locator('#plot-canvas')
                .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL()),
        )
        .not.toBe(before);
});

test('schreibt mit dem Tastenfeld in das Plot-Feld und meldet Fehler', async ({ page }) => {
    await openTab(page, 'PLOT');
    await expect(page.getByLabel('Funktionen, durch Semikolon')).toBeVisible();
    for (const value of ['ln(', 'x', ')']) {
        await page.locator(`.btn[data-value="${value}"]`).click();
    }
    await page.locator('#execute').click();
    await expect(page.locator('[data-plot-inspect-out]')).toContainText('undef');

    for (const [source, message] of [
        ['sin(', 'Ausdruck unvollständig'],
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
    await expect(page.getByLabel('Funktionen, durch Semikolon')).toHaveValue(
        '"><img src=x onerror=alert(1)>',
    );
    await expect(page.locator('img')).toHaveCount(0);
});

test('öffnet jeden Modus über seinen Direktlink', async ({ page }) => {
    for (const [address, tab] of [
        ['#mat', 'MAT'],
        ['#plot', 'PLOT'],
        ['#bin', 'BIN'],
        ['#ana', 'ANA'],
        ['#conv', 'CONV'],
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
        for (const tab of ['STD', 'MAT', 'BIN', 'PLOT', 'ANA', 'TRIG', 'CONV', 'FRAC']) {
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
    await expect(page.getByRole('tab', { name: 'Verlauf' })).toBeVisible();
});

/** Bringt jeden Modus in einen Zustand, der möglichst viele Elemente zeigt. */
const populate: Readonly<Record<string, (page: Page) => Promise<void>>> = {
    STD: async (page) => {
        for (const expression of ['1/3+√2', 'x²=5x−6', 'r=2.5', '1÷0']) {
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
    BIN: async (page) => {
        await page.locator('[data-radix-width="64"]').click();
        await page.locator('#display').fill('127 + 1');
        await page.locator('#execute').click();
        for (const details of await page.locator('#view2 summary').all()) await details.click();
    },
    PLOT: async (page) => {
        await plot(page, 'x^3-x; floor(x)');
        await page.getByRole('tab', { name: 'Diskussion' }).click();
        await page.locator('.plot-discussion').first().waitFor();
    },
    TRIG: async (page) => {
        await page.locator('[data-trig-input]').fill('2·sin(x)² = 1');
        await page.locator('#execute').click();
    },
    CONV: async (page) => {
        await page.locator('[data-conv-input]').fill('7 l/100 km → mi/gal');
        await page.locator('#execute').click();
        await page.locator('#view5 summary').click();
    },
    FRAC: async (page) => {
        await page.locator('#fractal-canvas[aria-busy="false"]').waitFor();
        await page.getByRole('button', { name: 'Julia' }).click();
        await page.locator('#fractal-canvas[aria-busy="false"]').waitFor();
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
            if (theme === 'light') await page.locator('#theme-toggle').click();
            // Der Bildschirm verschwindet sonst nach vier Sekunden; unter Last dauert das Messen
            // länger. Die Dauer selbst prüft der Unit-Test.
            await page.addInitScript((introDuration) => {
                const start = window.setTimeout.bind(window);
                window.setTimeout = ((handler: () => void, delay?: number) =>
                    delay === introDuration ? 0 : start(handler, delay)) as typeof setTimeout;
            }, 4000);
            await page.reload();
            // Erst messen, wenn alle Zeilen eingeblendet sind.
            await page.evaluate(() =>
                Promise.all(
                    document
                        .getAnimations()
                        .filter(
                            (animation) =>
                                animation instanceof CSSAnimation &&
                                animation.animationName === 'boot-line',
                        )
                        .map(({ finished }) => finished),
                ),
            );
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
