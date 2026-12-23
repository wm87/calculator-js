import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { openTab, test } from './test.ts';

const canvasOf = (page: Page) => page.locator('#fractal-canvas');
const readout = (page: Page) => page.locator('[data-fractal-readout]');
const ready = (page: Page) => page.locator('#fractal-canvas[aria-busy="false"]').waitFor();

const image = async (page: Page) => {
    await ready(page);
    return canvasOf(page).evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
};

/** Farbe des Bildpunkts an einer relativen Position der Zeichenfläche. */
const pixelAt = (page: Page, x: number, y: number) =>
    canvasOf(page).evaluate(
        (canvas: HTMLCanvasElement, [left, top]) =>
            Array.from(
                canvas
                    .getContext('2d')
                    ?.getImageData(canvas.width * left, canvas.height * top, 1, 1)
                    .data.slice(0, 3) ?? [],
            ),
        [x, y] as const,
    );

/** Zahl abweichender Farbwerte. Gleiche Bilder können als PNG verschieden kodiert sein. */
const countDifferences = (page: Page, first: string, second: string) =>
    page.evaluate(
        async (sources) => {
            const [a, b] = await Promise.all(
                sources.map(async (source) => {
                    const picture = new Image();
                    picture.src = source;
                    await picture.decode();
                    const canvas = document.createElement('canvas');
                    canvas.width = picture.width;
                    canvas.height = picture.height;
                    const context = canvas.getContext('2d');
                    context?.drawImage(picture, 0, 0);
                    return context?.getImageData(0, 0, canvas.width, canvas.height).data;
                }),
            );
            if (a === undefined || a.length !== b?.length) return Infinity;
            return a.reduce((count, value, index) => count + Number(value !== b[index]), 0);
        },
        [first, second],
    );

test.beforeEach(async ({ page }) => {
    await openTab(page, 'FRAC');
    await ready(page);
});

test('zeichnet die Mandelbrot-Menge', async ({ page }) => {
    await expect(readout(page)).toHaveText('−0.65 + 0i · 1× · 200 It.');
    expect(await pixelAt(page, 0.5, 0.5)).toEqual([4, 6, 10]);
    expect(await pixelAt(page, 0.02, 0.02)).not.toEqual([4, 6, 10]);
});

test('zoomt und verschiebt mit Maus und Tastatur', async ({ page, isMobile }) => {
    const home = await image(page);
    if (!isMobile) {
        await canvasOf(page).hover();
        await page.mouse.wheel(0, -500);
        await expect(readout(page)).toContainText('2.72×');
        await canvasOf(page).dblclick();
        await expect(readout(page)).toContainText('6.8×');
    }
    await canvasOf(page).focus();
    await page.keyboard.press('0');
    await expect(readout(page)).toContainText('−0.65 + 0i · 1×');
    expect(await image(page)).toBe(home);

    await page.keyboard.press('+');
    await expect(readout(page)).toContainText('1.6×');
    await page.keyboard.press('ArrowRight');
    await expect(readout(page)).toContainText('−0.4875 + 0i');
    await page.keyboard.press('ArrowUp');
    await expect(readout(page)).toContainText('−0.4875 + 0.1625i');
    expect(await image(page)).not.toBe(home);

    await page.getByRole('button', { name: 'Übersicht' }).click();
    expect(await image(page)).toBe(home);
});

test('gilt ab der Eingabe als beschäftigt und exportiert das neue Bild', async ({ page }) => {
    // Ohne Pause zwischen Klick und Abfrage, also noch vor dem nächsten Bildaufbau.
    const state = await page.evaluate(() => {
        const click = (name: string) => {
            document.querySelector<HTMLElement>(`[data-fractal-${name}]`)?.click();
        };
        click('zoom-in');
        return document.querySelector('#fractal-canvas')?.getAttribute('aria-busy');
    });
    expect(state).toBe('true');

    const zoomed = await image(page);
    const download = page.waitForEvent('download');
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('[data-fractal-home]')?.click();
        document.querySelector<HTMLElement>('[data-fractal-export]')?.click();
    });
    const file = await readFile(await (await download).path());
    const exported = `data:image/png;base64,${file.toString('base64')}`;
    expect(await countDifferences(page, exported, zoomed)).toBeGreaterThan(1000);
    expect(await countDifferences(page, exported, await image(page))).toBe(0);
});

test('folgt beim Ziehen dem Zeiger', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Ziehen mit der Maus');
    const box = await canvasOf(page).boundingBox();
    if (box === null) throw new Error('Zeichenfläche fehlt');
    const inside = [box.x + box.width / 2, box.y + box.height / 2] as const;
    await page.mouse.move(...inside);
    await page.mouse.down();
    await page.mouse.move(inside[0] - box.width / 2, inside[1], { steps: 5 });
    await page.mouse.up();
    await ready(page);
    expect(await pixelAt(page, 0.5, 0.5)).not.toEqual([4, 6, 10]);
    await expect(readout(page)).toContainText('· 1×');
});

test('zoomt mit zwei Fingern', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Fingergesten');
    const box = await canvasOf(page).boundingBox();
    if (box === null) throw new Error('Zeichenfläche fehlt');
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const fingers = (distance: number) => [
        { x: x - distance, y, id: 1 },
        { x: x + distance, y, id: 2 },
    ];
    const client = await page.context().newCDPSession(page);
    const send = (type: 'touchEnd' | 'touchMove' | 'touchStart', distance?: number) =>
        client.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: distance === undefined ? [] : fingers(distance),
        });
    await send('touchStart', 30);
    await send('touchMove', 60);
    await send('touchMove', 90);
    await send('touchEnd');
    await expect(readout(page)).toContainText('· 3×');
});

test('wählt eine Julia-Menge aus der Mandelbrot-Menge', async ({ page }) => {
    const mandelbrot = await image(page);
    await page.getByRole('button', { name: 'Julia wählen' }).click();
    await expect(page.getByText('Punkt antippen')).toBeVisible();
    await canvasOf(page).click();
    await expect(page.getByLabel('Fraktal', { exact: true })).toHaveValue('julia');
    await expect(page.getByLabel('Julia-Konstante, Realteil')).toHaveValue(/^-0\.6[45]/);
    expect(await image(page)).not.toBe(mandelbrot);

    await page.getByLabel('Fraktal', { exact: true }).selectOption('mandelbrot');
    await page.getByRole('button', { name: 'Julia wählen' }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Punkt antippen')).toBeHidden();
    expect(await image(page)).toBe(mandelbrot);
});

test('nimmt die Julia-Konstante über das Tastenfeld an', async ({ page }) => {
    await page.getByLabel('Fraktal', { exact: true }).selectOption('julia');
    const initial = await image(page);
    const real = page.getByLabel('Julia-Konstante, Realteil');
    await real.fill('');
    await expect(real).toHaveAttribute('aria-invalid');
    for (const value of ['−', '0', '.', '4']) {
        await page.locator(`.btn[data-value="${value}"]`).click();
    }
    await expect(real).toHaveValue('−0.4');
    await expect(real).not.toHaveAttribute('aria-invalid');
    await page.getByLabel('Julia-Konstante, Imaginärteil').fill('0,6');
    expect(await image(page)).not.toBe(initial);

    await page.locator('#clear').click();
    await expect(page.getByLabel('Julia-Konstante, Imaginärteil')).toHaveValue('0.6');
});

test('besucht Orte und vergisst die Auswahl nach eigener Bewegung', async ({ page }) => {
    const places = page.getByLabel('Sehenswürdigkeiten');
    await places.selectOption('Tiefe Spirale');
    await expect(readout(page)).toContainText('650 Mio.×');
    await expect(places).toHaveValue('Tiefe Spirale');
    await places.selectOption('Armada');
    await expect(page.getByLabel('Fraktal', { exact: true })).toHaveValue('burningShip');
    await page.getByRole('button', { name: 'Vergrößern' }).click();
    await expect(places).toHaveValue('');
});

test('färbt um, ohne neu zu rechnen, und speichert als PNG', async ({ page }) => {
    const ocean = await image(page);
    await page.getByLabel('Farben').selectOption('fire');
    await expect(canvasOf(page)).toHaveAttribute('aria-busy', 'false');
    expect(await image(page)).not.toBe(ocean);

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Als PNG speichern' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('fraktal-mandelbrot.png');
    const signature = (await readFile(await file.path())).subarray(1, 4).toString();
    expect(signature).toBe('PNG');
});

test('kehrt nach dem Aus- und Einschalten zur Grundeinstellung zurück', async ({ page }) => {
    await page.getByLabel('Sehenswürdigkeiten').selectOption('Dendrit');
    await page.locator('#power').click();
    await page.locator('#power').click();
    await openTab(page, 'FRAC');
    await expect(page.getByLabel('Fraktal', { exact: true })).toHaveValue('mandelbrot');
    await expect(readout(page)).toHaveText('−0.65 + 0i · 1× · 200 It.');
});
