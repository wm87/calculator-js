import { expect, type Page } from '@playwright/test';
import { expectAccessible, openTab, test } from './test.ts';

const canvasOf = (page: Page) => page.locator('#plot-canvas');
const position = (page: Page) => page.getByRole('textbox', { name: 'Stelle x' });
const values = (page: Page) => page.locator('[data-plot-inspect-out]');

async function plot(page: Page, expression: string, from = '-10', to = '10'): Promise<void> {
    await openTab(page, 'PLOT');
    await page.getByRole('textbox', { name: 'Intervall von' }).fill(from);
    await page.getByRole('textbox', { name: 'Intervall bis' }).fill(to);
    await page.getByLabel('Funktionen, durch Semikolon').fill(expression);
    await page.getByRole('button', { name: 'Zeichnen', exact: true }).click();
    await expect(canvasOf(page)).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
}

/** Stelle x unter einem Punkt der Zeichenfläche; `share` läuft von links nach rechts. */
async function pickAt(page: Page, share: number): Promise<number> {
    const box = await canvasOf(page).boundingBox();
    if (box === null) throw new Error('Kein Graph');
    const before = await position(page).inputValue();
    // Zwei schnelle Klicks wären ein Doppelklick, und der setzt den Ausschnitt zurück.
    await page.waitForTimeout(600);
    await page.mouse.click(box.x + share * box.width, box.y + box.height / 2);
    await expect(position(page)).not.toHaveValue(before);
    return Number(await position(page).inputValue());
}

const widthOf = async (page: Page): Promise<number> => {
    const left = await pickAt(page, 0.3);
    return (await pickAt(page, 0.7)) - left;
};

/** Mittlere Zeile der grünen Nullstellen als Anteil der Bildhöhe, von oben gezählt */
const rowOfZeros = (page: Page): Promise<number> =>
    canvasOf(page).evaluate((canvas: HTMLCanvasElement) => {
        const { width, height } = canvas;
        const styles = getComputedStyle(document.documentElement);
        const green = styles.getPropertyValue('--chart-zero').trim().slice(1);
        const pixels = canvas.getContext('2d')?.getImageData(0, 0, width, height).data ?? [];
        const rows: number[] = [];
        // Ganz oben steht dasselbe Zeichen in der Legende.
        for (let at = 4 * width * Math.ceil(height / 5); at < pixels.length; at += 4) {
            const color = [0, 1, 2].map((part) => pixels[at + part] ?? 0);
            const hex = color.map((part) => part.toString(16).padStart(2, '0')).join('');
            if (hex === green) rows.push(Math.floor(at / 4 / width));
        }
        return rows.reduce((sum, row) => sum + row, 0) / rows.length / height;
    });

test('verschiebt und vergrößert den Graphen mit der Tastatur', async ({ page }) => {
    await plot(page, 'x^3-3x', '-3', '3');
    const width = await widthOf(page);
    const middle = await pickAt(page, 0.5);
    await canvasOf(page).focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    expect((await pickAt(page, 0.5)) - middle).toBeCloseTo(1.2, 1);
    await canvasOf(page).focus();
    for (let count = 0; count < 4; count += 1) await page.keyboard.press('+');
    expect((await widthOf(page)) / width).toBeCloseTo(1.25 ** -4, 1);
    await canvasOf(page).focus();
    await page.keyboard.press('0');
    expect(await widthOf(page)).toBeCloseTo(width, 1);
});

test('vergrößert und verschiebt den Graphen allein durch Antippen', async ({ page, isMobile }) => {
    await plot(page, 'x^3-3x', '-3', '3');
    const tap = async (name: string): Promise<void> => {
        const tool = page.getByRole('button', { name, exact: true });
        const box = await tool.boundingBox();
        expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(24);
        await (isMobile ? tool.tap() : tool.click());
    };
    const width = await widthOf(page);
    const middle = await pickAt(page, 0.5);
    await tap('Vergrößern');
    expect((await widthOf(page)) / width).toBeCloseTo(1.25 ** -2, 1);
    await tap('Verkleinern');
    await tap('Ausschnitt nach rechts');
    expect((await pickAt(page, 0.5)) - middle).toBeCloseTo(1.2, 1);
    await tap('Zoom 1:1');
    const row = await rowOfZeros(page);
    await tap('Ausschnitt nach oben');
    // Der Ausschnitt rückt um ein Fünftel nach oben, die Kurve darin nach unten.
    await expect.poll(async () => (await rowOfZeros(page)) - row).toBeGreaterThan(0.1);
    await tap('Zoom 1:1');
    await expect.poll(async () => (await rowOfZeros(page)) - row).toBeCloseTo(0, 2);
});

test('wählt oder verschiebt bei jedem Druck mit der Maus, nie beides', async ({
    page,
    isMobile,
}) => {
    test.skip(isMobile, 'Maus gibt es nur auf dem Desktop');
    await plot(page, 'x^3-3x', '-3', '3');
    const box = await canvasOf(page).boundingBox();
    if (box === null) throw new Error('Kein Graph');
    const [x, y] = [box.x + 0.4 * box.width, box.y + box.height / 2];
    const home = await pickAt(page, 0.5);
    for (const distance of [0, 3, 5, 9, 14, 40]) {
        await position(page).fill('0');
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + distance, y, { steps: 4 });
        await page.mouse.up();
        const isPicked = (await position(page).inputValue()) !== '0';
        const isMoved = Math.abs((await pickAt(page, 0.5)) - home) > 0.05;
        expect([isPicked, isMoved], `${distance} Pixel`).toEqual([distance < 10, distance >= 10]);
        await page.getByRole('button', { name: 'Zoom 1:1' }).click();
    }
});

test('zoomt mit zwei Fingern und verschiebt mit einem', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Fingergesten gibt es nur auf dem Telefon');
    await plot(page, 'tan(x)', '-3', '3');
    const box = await canvasOf(page).boundingBox();
    if (box === null) throw new Error('Kein Graph');
    const session = await page.context().newCDPSession(page);
    const send = (type: 'touchEnd' | 'touchMove' | 'touchStart', places: readonly number[]) =>
        session.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: places.map((share, id) => ({
                x: box.x + share * box.width,
                y: box.y + (0.5 + 0.1 * id) * box.height,
                id,
            })),
        });
    const width = await widthOf(page);
    const middle = await pickAt(page, 0.5);

    await send('touchStart', [0.3, 0.7]);
    for (const step of [0.02, 0.04, 0.06, 0.08, 0.1]) {
        await send('touchMove', [0.3 + step, 0.7 - step]);
    }
    await send('touchEnd', []);
    expect(await widthOf(page)).toBeGreaterThan(1.5 * width);

    await page.getByRole('button', { name: 'Zoom 1:1' }).click();
    await position(page).fill('0');
    await send('touchStart', [0.7]);
    for (const share of [0.65, 0.6, 0.55, 0.5]) await send('touchMove', [share]);
    await send('touchEnd', []);
    await expect(position(page)).toHaveValue('0');
    expect(await pickAt(page, 0.5)).toBeGreaterThan(middle + 0.5);
});

test('behält den Ausschnitt beim Wechsel des Farbschemas', async ({ page }) => {
    await plot(page, 'x^3-3x', '-3', '3');
    await canvasOf(page).focus();
    for (let count = 0; count < 5; count += 1) await page.keyboard.press('+');
    const width = await widthOf(page);
    await page.locator('#theme-toggle').click();
    expect(await widthOf(page)).toBeCloseTo(width, 1);
});

test('sagt, warum sich eine Stelle x nicht lesen lässt', async ({ page }) => {
    await plot(page, 'x³ − 3x', '-3', '3');
    await expect(position(page)).not.toHaveAttribute('aria-invalid');
    await position(page).fill('abc');
    await expect(values(page)).toHaveText(
        'Stelle x: Unbekannter Name „abc“. Die Variable heißt x.',
    );
    await expect(position(page)).toHaveAttribute('aria-invalid', 'true');
    await expectAccessible(page);

    await position(page).fill('2+');
    await expect(values(page)).toHaveText('–');
    await expect(position(page)).not.toHaveAttribute('aria-invalid');
    await position(page).press('Enter');
    await expect(values(page)).toHaveText('Stelle x: Ausdruck unvollständig');
    await position(page).fill('2');
    await expect(values(page)).toHaveText('f(2)=2');
    await expect(position(page)).not.toHaveAttribute('aria-invalid');
    // Auch wer das Feld nur verlässt, erfährt davon.
    await position(page).fill('2+');
    await position(page).blur();
    await expect(position(page)).toHaveAttribute('aria-invalid', 'true');
});

test('rückt einen Punkt der Diskussion in den gewählten Ausschnitt', async ({ page }) => {
    await plot(page, 'x³ − 3x', '-3', '3');
    await canvasOf(page).focus();
    for (const key of ['+', '+', '+', '+', '+', 'ArrowRight', 'ArrowRight', 'ArrowRight']) {
        await page.keyboard.press(key);
    }
    const width = await widthOf(page);
    await page.getByRole('tab', { name: 'Diskussion' }).click();
    await page.locator('[data-plot-badge="N"]').first().click();
    await expect(values(page)).toHaveText('f(−√3)=0');
    await expect(canvasOf(page)).toBeFocused();
    const [left, right] = [await pickAt(page, 0.2), await pickAt(page, 0.9)];
    expect(left).toBeLessThan(-1.733);
    expect(right).toBeGreaterThan(-1.732);
    expect(await widthOf(page)).toBeCloseTo(width, 1);
});

test('bleibt während einer langen Kurvendiskussion bedienbar', async ({ page }) => {
    await openTab(page, 'PLOT');
    await page.getByLabel('Funktionen, durch Semikolon').fill('tan(x²); 1/cos(x²)');
    await page.getByRole('button', { name: 'Zeichnen', exact: true }).click();
    await expect(canvasOf(page)).toHaveAttribute('aria-busy', 'true');
    // Eine blockierte Seite nähme die Eingabe erst nach der Rechnung an.
    await position(page).fill('0');
    await expect(values(page)).toHaveText('f1(0)=0 · f2(0)=1');
    await page.getByRole('tab', { name: 'Diskussion' }).click();
    await expect(page.getByRole('tabpanel', { name: 'Diskussion' })).toContainText('läuft');
    // Ein neuer Auftrag wartet nicht auf den alten.
    await plot(page, 'x');
    await page.getByRole('tab', { name: 'Diskussion' }).click();
    await expect(page.getByRole('tabpanel', { name: 'Diskussion' })).toContainText(
        'punktsymmetrisch',
    );
});

test('speichert den Graphen in Druckauflösung', async ({ page }) => {
    await plot(page, 'sin(x)');
    const before = await canvasOf(page).evaluate((canvas: HTMLCanvasElement) => canvas.width);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'PNG' }).click();
    const chunks: Buffer[] = [];
    for await (const chunk of await (await download).createReadStream()) {
        chunks.push(chunk as Buffer);
    }
    // Breite im Kopf der PNG-Datei
    expect(Buffer.concat(chunks).readUInt32BE(16)).toBeGreaterThanOrEqual(1919);
    expect(await canvasOf(page).evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBe(before);
});

test('macht in niedrigen Fenstern alle Beispiele erreichbar', async ({ page, isMobile }) => {
    const sizes = isMobile
        ? [{ width: 320, height: 568 }]
        : [
              { width: 1366, height: 650 },
              { width: 1024, height: 600 },
          ];
    for (const size of sizes) {
        await page.setViewportSize(size);
        await openTab(page, 'PLOT');
        const graph = page.getByRole('tabpanel', { name: 'Graph' });
        for (const example of await graph.locator('.report-examples button').all()) {
            await example.scrollIntoViewIfNeeded();
            await expect(example).toBeInViewport({ ratio: 0.99 });
        }
        const isScrollable = await graph.evaluate(
            (panel) =>
                panel.scrollHeight <= panel.clientHeight ||
                getComputedStyle(panel).overflowY === 'auto',
        );
        expect(isScrollable).toBe(true);
    }
});

test('ist mit gezeichnetem Graphen barrierefrei', async ({ page }) => {
    await plot(page, 'x³ − 3x; tan(x)', '-3', '3');
    for (const name of ['Diskussion', 'Werte', 'Graph']) {
        await page.getByRole('tab', { name }).click();
        await expectAccessible(page);
    }
});
