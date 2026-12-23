import { expect, type Page } from '@playwright/test';
import { expectAccessible, openTab, test } from './test.ts';

const field = (page: Page, label: string) => page.getByRole('textbox', { name: label });
const result = (page: Page) => page.locator('.calculus-result');

async function compute(page: Page, expression: string, operation: string): Promise<void> {
    await field(page, 'Funktionsterm f(x)').fill(expression);
    await page.getByRole('button', { name: `${operation}:` }).click();
}

/** Anteil der Zeichenfläche mit annähernd dieser Farbe, in Pixeln */
const countPixels = (page: Page, [red, green, blue]: readonly [number, number, number]) =>
    page.locator('.calculus-canvas canvas').evaluate(
        (canvas: HTMLCanvasElement, [r, g, b]) => {
            const { data } = canvas
                .getContext('2d')
                ?.getImageData(0, 0, canvas.width, canvas.height) ?? { data: [] };
            let count = 0;
            for (let i = 0; i < data.length; i += 4) {
                const isClose =
                    Math.abs((data[i] ?? 0) - r) < 14 &&
                    Math.abs((data[i + 1] ?? 0) - g) < 14 &&
                    Math.abs((data[i + 2] ?? 0) - b) < 14;
                if (isClose && (data[i + 3] ?? 0) > 200) count += 1;
            }
            return count;
        },
        [red, green, blue] as const,
    );

const BLUE = [37, 99, 235] as const;
const ORANGE = [194, 65, 12] as const;

test.beforeEach(async ({ page }) => {
    await openTab(page, 'ANA');
    await expect(field(page, 'Funktionsterm f(x)')).toBeVisible();
});

test('setzt Ergebnis und Rechenweg als Formeln', async ({ page }) => {
    await compute(page, 'x²·sin(3x)', 'Erste Ableitung');
    await expect(result(page).locator('math').first()).toBeVisible();
    await expect(result(page).locator('msup').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Rechenweg' }).click();
    await expect(page.locator('.calculus-steps li')).toHaveCount(5);
    await expect(page.locator('.calculus-steps li').first()).toContainText('Produktregel');
});

test('zeichnet Funktion, Stammfunktion und Fläche', async ({ page }) => {
    await compute(page, 'sin(x)', 'Stammfunktion');
    await page.getByRole('tab', { name: 'Graph' }).click();
    await expect(page.locator('.calculus-canvas canvas')).toBeVisible();
    await expect.poll(() => countPixels(page, BLUE)).toBeGreaterThan(200);
    expect(await countPixels(page, ORANGE)).toBeGreaterThan(100);

    await field(page, 'Obere Grenze b').fill('π');
    await compute(page, 'sin(x)', 'Bestimmtes Integral von a bis b');
    await expect(result(page)).toContainText('2');
    await page.getByRole('tab', { name: 'Graph' }).click();
    await expect.poll(() => countPixels(page, BLUE)).toBeGreaterThan(200);
    expect(await countPixels(page, ORANGE)).toBe(0);
});

test('erklärt Divergenz und fehlende Stammfunktionen', async ({ page }) => {
    await field(page, 'Untere Grenze a').fill('-1');
    await compute(page, '1/x', 'Bestimmtes Integral von a bis b');
    await expect(result(page)).toContainText('divergent');
    await expect(page.locator('.calculus-facts')).toContainText('Cauchy-Hauptwert');
    await compute(page, 'e^(x³)', 'Stammfunktion');
    await expect(page.locator('.calculus-facts')).toContainText('Satz von Liouville');
});

test('lässt sich allein mit der Tastatur bedienen', async ({ page }) => {
    await field(page, 'Funktionsterm f(x)').focus();
    await page.keyboard.type('x^3');
    await page.keyboard.press('Enter');
    await expect(result(page)).toContainText('3');
    await field(page, 'Stelle x₀ der Tangente').focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('2');
    await page.keyboard.press('Enter');
    await expect(page.locator('.calculus-facts')).toContainText('Normale');
    await page.getByRole('tab', { name: 'Ergebnis' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tabpanel', { name: 'Rechenweg' })).toBeVisible();
});

test('bricht lange Formeln um, statt sie abzuschneiden', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await compute(page, 'x³+2x²+3x+4+sin(x)+cos(2x)+e^x', 'Stammfunktion');
    const panel = page.locator('#calculus-panel-result');
    const overflow = await panel.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
});

for (const theme of ['dark', 'light'] as const) {
    test(`ist in allen Reitern barrierefrei (${theme})`, async ({ page }) => {
        if (theme === 'light') await page.locator('#theme-toggle').click();
        await expectAccessible(page);
        await compute(page, 'e^(-x²)/(x-1)', 'Stammfunktion');
        await compute(page, 'e^(-x²)', 'Stammfunktion');
        await page.locator('#view7 summary').click();
        await expectAccessible(page);
        await compute(page, 'x²·sin(3x)/(x+1)', 'Zweite Ableitung');
        for (const tab of ['Rechenweg', 'Graph']) {
            await page.getByRole('tab', { name: tab }).click();
            await expectAccessible(page);
        }
        await compute(page, 'x+', 'Erste Ableitung');
        await expect(page.getByRole('alert')).toBeVisible();
        await expectAccessible(page);
    });
}
