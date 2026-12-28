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

const BLUE = [96, 165, 250] as const;
const ORANGE = [251, 146, 60] as const;

test.beforeEach(async ({ page }) => {
    await openTab(page, 'ANA');
    await expect(field(page, 'Funktionsterm f(x)')).toBeVisible();
});

test('setzt Ergebnis und Rechenweg als Formeln', async ({ page }) => {
    await compute(page, 'x²·sin(3x)', 'Erste Ableitung');
    await expect(result(page).locator('math').first()).toBeVisible();
    await expect(result(page).locator('msup').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Rechenweg' }).click();
    await expect(page.locator('.report-steps li')).toHaveCount(5);
    await expect(page.locator('.report-steps li').first()).toContainText('Produktregel');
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

/** Farbe eines Bildpunkts; die Lage ist ein Anteil von Breite und Höhe. */
const colorAt = (page: Page, x: number, y: number) =>
    page.locator('.calculus-canvas canvas').evaluate(
        (canvas: HTMLCanvasElement, [left, top]) => {
            const place = [left * canvas.width, top * canvas.height].map(Math.round);
            const { data } = canvas
                .getContext('2d')
                ?.getImageData(place[0] ?? 0, place[1] ?? 0, 1, 1) ?? { data: [] };
            return [...data].join(' ');
        },
        [x, y] as const,
    );

test('zeigt die ganze Fläche unter einer Glocke weit weg von null', async ({ page }) => {
    await field(page, 'Untere Grenze a').fill('-∞');
    await field(page, 'Obere Grenze b').fill('∞');
    await compute(page, 'e^(-(x-100)²)', 'Bestimmtes Integral von a bis b');
    await page.getByRole('tab', { name: 'Graph' }).click();
    await expect.poll(() => countPixels(page, BLUE)).toBeGreaterThan(200);
    // In der Mitte ist die Glocke hoch, am Rand läuft sie aus.
    const [middle, side] = [await colorAt(page, 0.53, 0.6), await colorAt(page, 0.17, 0.4)];
    expect(middle).not.toBe(side);
});

test('färbt die Fläche auch an einer senkrechten Tangente nur blass', async ({ page }) => {
    await compute(page, 'arcsin(x)', 'Bestimmtes Integral von a bis b');
    await page.getByRole('tab', { name: 'Graph' }).click();
    await expect.poll(() => countPixels(page, BLUE)).toBeGreaterThan(200);
    const canvas = page.locator('.calculus-canvas canvas');
    // Dicht vor x = 1 drängen sich die Punkte der Linie; übereinander wäre die Fläche dort deckend.
    const alpha = await canvas.evaluate((element: HTMLCanvasElement) => {
        const { width, height } = element;
        const { data } = element.getContext('2d')?.getImageData(0, 0, width, height) ?? {
            data: [],
        };
        const row = Math.round(0.75 * height);
        const values = Array.from({ length: width }, (_, x) => data[4 * (row * width + x) + 3]);
        const filled = values.filter((value = 0) => value > 20 && value < 200);
        const opaque = values.filter((value = 0) => value >= 200);
        return { filled: filled.length / width, opaque: opaque.length };
    });
    expect(alpha.filled).toBeGreaterThan(0.2);
    // Kurve, Achse und Gitterlinien dürfen die Zeile kreuzen, eine deckende Fläche nicht.
    expect(alpha.opaque).toBeLessThan(40);
});

/** Kontrast der Farben im Graphen zu seinem wirklich sichtbaren Hintergrund */
const contrastsOf = (page: Page) =>
    page.locator('.calculus-canvas canvas').evaluate((canvas) => {
        const channels = (color: string): number[] => {
            const probe = document.createElement('canvas');
            const context = probe.getContext('2d');
            if (context === null) return [];
            context.fillStyle = color;
            context.fillRect(0, 0, 1, 1);
            return [...context.getImageData(0, 0, 1, 1).data];
        };
        const luminance = (color: string): number => {
            const [r = 0, g = 0, b = 0] = channels(color).map((channel) => {
                const value = channel / 255;
                return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        let ground: Element | null = canvas;
        while (ground !== null && channels(getComputedStyle(ground).backgroundColor)[3] === 0) {
            ground = ground.parentElement;
        }
        const paper = luminance(getComputedStyle(ground ?? canvas).backgroundColor);
        const styles = getComputedStyle(document.documentElement);
        const contrastTo = (name: string): number => {
            const ink = luminance(styles.getPropertyValue(`--chart-${name}`));
            return (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05);
        };
        return { text: contrastTo('text'), axis: contrastTo('axis'), line: contrastTo('1') };
    });

for (const [theme, contrast] of [
    ['dunkler', 'light'],
    ['heller', 'dark'],
] as const) {
    test(`bleibt mit ${theme} App und gegenteiligem Kontrastdesign lesbar`, async ({ page }) => {
        if (theme === 'heller') await page.locator('#theme-toggle').click();
        await page.emulateMedia({ forcedColors: 'active', colorScheme: contrast });
        await compute(page, 'x²', 'Erste Ableitung');
        await page.getByRole('tab', { name: 'Graph' }).click();
        await expect(page.locator('.calculus-canvas canvas')).toBeVisible();
        const { text, axis, line } = await contrastsOf(page);
        expect(text).toBeGreaterThanOrEqual(4.5);
        expect(axis).toBeGreaterThanOrEqual(3);
        expect(line).toBeGreaterThanOrEqual(3);
    });
}

test('rechnet mit der Taste = aus einem Grenzenfeld das Integral', async ({ page }) => {
    await field(page, 'Funktionsterm f(x)').fill('x²');
    await field(page, 'Obere Grenze b').fill('3');
    await page.locator('#execute').click();
    await expect(result(page)).toContainText('9');
    await expect(page.locator('.report-facts')).toContainText('Stammfunktion');
});

test('erklärt Divergenz und fehlende Stammfunktionen', async ({ page }) => {
    await field(page, 'Untere Grenze a').fill('-1');
    await compute(page, '1/x', 'Bestimmtes Integral von a bis b');
    await expect(result(page)).toContainText('divergent');
    await expect(page.locator('.report-facts')).toContainText('Cauchy-Hauptwert');
    await compute(page, 'e^(x³)', 'Stammfunktion');
    await expect(page.locator('.report-facts')).toContainText('Satz von Liouville');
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
    await expect(page.locator('.report-facts')).toContainText('Normale');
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

test('trennt umbrochene Formelzeilen voneinander', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const source of ['x^x·sin(x)/(x²+1)', 'sin(x)/(x²+1)+cos(x)/(x+1)²+e^x/x']) {
        await compute(page, source, 'Erste Ableitung');
        const gap = await result(page)
            .locator('math')
            .evaluateAll((parts) => {
                const boxes = parts.map((part) => part.getBoundingClientRect());
                const gaps = boxes.flatMap((box, index) => {
                    const next = boxes[index + 1];
                    // Eine neue Zeile beginnt weiter links als die vorige aufhört.
                    return next === undefined || next.left >= box.right - 1
                        ? []
                        : [next.top - box.bottom];
                });
                return gaps.length === 0 ? null : Math.min(...gaps);
            });
        expect(gap, source).not.toBeNull();
        expect(gap, source).toBeGreaterThan(3);
    }
});

test('nennt im Verlauf Grenzen und Stelle, auch auf schmalen Geräten ganz', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await field(page, 'Untere Grenze a').fill('-π/4+1/3');
    await field(page, 'Obere Grenze b').fill('3π/4+√2/100');
    await compute(page, 'x²·sin(3x)+cos(x)', 'Bestimmtes Integral von a bis b');
    await compute(page, 'x²', 'Tangente und Normale bei x₀');
    const history = page.locator('#view7 details');
    await history.locator('summary').click();
    const entries = history.getByRole('button');
    await expect(entries.first()).toContainText('x² (bei 0)');
    await expect(entries.last()).toContainText('(von -π/4+1/3 bis 3π/4+√2/100)');
    const cut = await entries.evaluateAll((buttons) =>
        Math.max(...buttons.map((entry) => entry.scrollWidth - entry.clientWidth)),
    );
    expect(cut).toBeLessThanOrEqual(0);
    await entries.last().click();
    await expect(field(page, 'Obere Grenze b')).toHaveValue('3π/4+√2/100');
    // Der Verlauf bleibt offen und der Fokus in ihm.
    await expect(entries.last()).toBeFocused();
});

test('führt bei einem Fehler zum Feld, das ihn enthält', async ({ page, isMobile }) => {
    await field(page, 'Obere Grenze b').fill('2+');
    await compute(page, 'x²', 'Bestimmtes Integral von a bis b');
    const upper = field(page, 'Obere Grenze b');
    await expect(page.getByRole('alert')).toHaveText('Obere Grenze b: Ausdruck unvollständig');
    await expect(upper).toHaveAttribute('aria-invalid', 'true');
    if (!isMobile) await expect(upper).toBeFocused();
    await expectAccessible(page);
    await upper.fill('2');
    await expect(upper).not.toHaveAttribute('aria-invalid');
    await expect(page.getByRole('alert')).toBeHidden();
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
