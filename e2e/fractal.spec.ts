import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { expectAccessible, openTab, test } from './test.ts';

const INSIDE = [4, 6, 10];

const canvasOf = (page: Page) => page.locator('#fractal-canvas');
const readout = (page: Page) => page.locator('[data-fractal-readout]');
const message = (page: Page) => page.locator('.fractal-message');
const kind = (page: Page) => page.getByLabel('Fraktal', { exact: true });
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();
const ready = (page: Page) =>
    page
        .locator('#fractal-canvas[aria-busy="false"]')
        .waitFor({ state: 'attached', timeout: 60_000 });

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

/** Tippt auf einen Punkt der Übersicht der Mandelbrot-Menge. */
const tapAt = async (page: Page, re: number, im: number) => {
    const box = await canvasOf(page).boundingBox();
    if (box === null) throw new Error('Zeichenfläche fehlt');
    const scale = Math.min(box.width, box.height) / 2.6;
    const position = { x: box.width / 2 + (re + 0.65) * scale, y: box.height / 2 - im * scale };
    await canvasOf(page).click({ position });
};

// Auf Rechnern mit wenigen Kernen dauern die Bilder ein Mehrfaches.
test.describe.configure({ timeout: 60_000 });

test.beforeEach(async ({ page }) => {
    await openTab(page, 'FRAC');
    await ready(page);
});

test('zeichnet die Mandelbrot-Menge', async ({ page }) => {
    await expect(readout(page)).toHaveText(/^−0\.65 \+ 0i · 1× · \d+ It\.$/);
    expect(await pixelAt(page, 0.5, 0.5)).toEqual(INSIDE);
    expect(await pixelAt(page, 0.02, 0.02)).not.toEqual(INSIDE);
});

test('zoomt und verschiebt mit Maus und Tastatur', async ({ page, isMobile }) => {
    const home = await image(page);
    if (!isMobile) {
        await canvasOf(page).hover();
        await page.mouse.wheel(0, -500);
        await expect(readout(page)).toContainText('2.72×');
        await canvasOf(page).dblclick();
        await expect(readout(page)).toContainText('6.8×');
        // Ein Doppelklick vergrößert nur, er markiert keinen Punkt.
        await expect(page.locator('.fractal-marker')).toBeHidden();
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
        document.querySelector<HTMLElement>('[data-fractal-zoom-in]')?.click();
        return document.querySelector('#fractal-canvas')?.getAttribute('aria-busy');
    });
    expect(state).toBe('true');

    const zoomed = await image(page);
    const download = page.waitForEvent('download');
    await page.evaluate(() => {
        document.querySelector<HTMLElement>('[data-fractal-home]')?.click();
        document.querySelector<HTMLElement>('[data-fractal-export]')?.click();
    });
    const file = await download;
    expect(file.suggestedFilename()).toBe('fraktal-mandelbrot.png');
    const content = await readFile(await file.path());
    const exported = `data:image/png;base64,${content.toString('base64')}`;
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
    expect(await pixelAt(page, 0.5, 0.5)).not.toEqual(INSIDE);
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

test('untersucht einen Punkt und öffnet seine Julia-Menge', async ({ page }) => {
    await tapAt(page, -0.12, 0.745);
    await expect(message(page)).toHaveText('c liegt in der Menge, Periode 3');
    await expect(page.locator('.fractal-marker')).toBeVisible();

    await tab(page, 'Punkt');
    const panel = page.locator('#fractal-panel-point');
    await expect(panel).toContainText('der Zyklus zieht an');
    await expect(panel).toContainText(/Zentrum\s*−0\.12256116/);
    await expect(panel.locator('.fractal-path circle')).toHaveCount(3);
    await expect(panel.locator('.report-steps > li')).toHaveCount(3);

    await page.getByRole('button', { name: 'Julia-Menge öffnen' }).click();
    await expect(kind(page)).toHaveValue('julia');
    await expect(page.getByLabel('Julia-Konstante, Realteil')).toHaveValue(/^−0\.1[12]/);
    expect(await pixelAt(page, 0.5, 0.5)).toEqual(INSIDE);

    // Zurück in der Parameterebene ist die Konstante markiert.
    await page.getByRole('button', { name: 'Zurück' }).click();
    await expect(kind(page)).toHaveValue('mandelbrot');
    await expect(page.locator('.fractal-marker')).toBeVisible();
});

test('beweist, dass ein Punkt entkommt', async ({ page }) => {
    await canvasOf(page).focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(message(page)).toContainText('c liegt in der Menge');
    await tapAt(page, 0.45, -0.7);
    await expect(message(page)).toContainText('c entkommt: |z');
    await tab(page, 'Punkt');
    await expect(page.locator('#fractal-panel-point')).toContainText('Abstand zum Rand');
});

test('findet ein Minibrot und fährt hin', async ({ page }) => {
    await page.getByLabel('Sehenswürdigkeiten').selectOption('Seepferdchental');
    await ready(page);
    await page.getByRole('button', { name: 'Minibrot' }).click();
    await expect(message(page)).toHaveText(/^Minibrot der Periode \d+, /);
    await expect(page.getByLabel('Sehenswürdigkeiten')).toHaveValue('');
    await ready(page);
    await tab(page, 'Daten');
    await expect(page.locator('#fractal-panel-data')).toContainText('Perioden');
});

test('zeigt 10²⁴-fache Vergrößerung und nennt das Verfahren', async ({ page }) => {
    test.slow();
    await page.getByLabel('Glättung').selectOption('1');
    await page.getByLabel('Sehenswürdigkeiten').selectOption('Versteckte Spirale');
    await expect(readout(page)).toContainText('2.6·10²⁴×');
    await ready(page);
    await tab(page, 'Daten');
    const panel = page.locator('#fractal-panel-data');
    await expect(panel).toContainText('Störungsrechnung');
    await expect(page.getByLabel('Mittelpunkt, Realteil')).toHaveValue(
        /^−0\.7436438870371587047521915/,
    );
    await expect(panel).toContainText('Boxdimension');
});

test('fährt zu eingegebenen Koordinaten, auch über das Tastenfeld', async ({ page }) => {
    await tab(page, 'Daten');
    await page.getByLabel('Mittelpunkt, Realteil').fill('-1,75');
    await page.getByLabel('Mittelpunkt, Imaginärteil').fill('x');
    await page.locator('#execute').click();
    await expect(page.getByLabel('Mittelpunkt, Imaginärteil')).toHaveAttribute('aria-invalid');
    await page.getByLabel('Mittelpunkt, Imaginärteil').fill('0');
    await page.getByLabel('Vergrößerung', { exact: true }).fill('');
    for (const value of ['4', '0']) await page.locator(`.btn[data-value="${value}"]`).click();
    await page.locator('#execute').click();
    await expect(readout(page)).toContainText('−1.75 + 0i · 40×');
});

test('gibt ein Bild als Link weiter', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Zwischenablage nur mit Freigabe lesbar');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByLabel('Sehenswürdigkeiten').selectOption('Dendrit');
    await page.getByLabel('Farben').selectOption('fire');
    await page.getByLabel('Färbung').selectOption('relief');
    const original = await image(page);
    await tab(page, 'Daten');
    await page.getByRole('button', { name: 'Link kopieren' }).click();
    await expect(page.locator('.copy-feedback')).toHaveText('Kopiert');
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(link).toContain('#frac?f=julia');

    const other = await context.newPage();
    await other.goto(link);
    await expect(kind(other)).toHaveValue('julia');
    await expect(other.getByLabel('Farben')).toHaveValue('fire');
    expect(await countDifferences(other, await image(other), original)).toBe(0);
    await other.goto(link.replace('f=julia', 'f=nichts'));
    await expect(message(other)).toContainText('keinen gültigen Bildausschnitt');
    await other.close();
});

test('nimmt die Julia-Konstante über das Tastenfeld an', async ({ page }) => {
    await kind(page).selectOption('julia');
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
    await expect(kind(page)).toHaveValue('burningShip');
    await expect(page.getByRole('button', { name: 'Minibrot' })).toBeHidden();
    await page.getByRole('button', { name: 'Vergrößern' }).click();
    await expect(places).toHaveValue('');
});

test('färbt um, ohne neu zu rechnen', async ({ page }) => {
    const pictures = new Set([await image(page)]);
    for (const [label, value] of [
        ['Farben', 'fire'],
        ['Färbung', 'relief'],
        ['Färbung', 'filaments'],
        ['Färbung', 'periods'],
    ] as const) {
        await page.getByLabel(label).selectOption(value);
        await expect(canvasOf(page)).toHaveAttribute('aria-busy', 'false');
        pictures.add(await image(page));
    }
    expect(pictures.size).toBe(5);
    expect(await pixelAt(page, 0.5, 0.5)).not.toEqual(INSIDE);
});

test('behält das Bild beim Wechsel der Reiter', async ({ page }) => {
    const before = await image(page);
    await tab(page, 'Punkt');
    await page.getByRole('button', { name: 'Bildmitte untersuchen' }).click();
    await expect(page.locator('#fractal-panel-point')).toContainText('in der Menge');
    await tab(page, 'Bild');
    await expect(canvasOf(page)).toHaveAttribute('aria-busy', 'false');
    expect(await image(page)).toBe(before);
    // Auch hinter einem anderen Reiter wird weitergerechnet.
    await tab(page, 'Daten');
    await kind(page).selectOption('tricorn');
    await expect(page.locator('#fractal-panel-data')).toContainText('Iterationsgrenze');
});

test('fährt mit Bewegung ans Ziel und lässt sich dabei unterbrechen', async ({ browser }) => {
    const page = await browser.newPage({ reducedMotion: 'no-preference' });
    await page.goto('/#frac');
    await ready(page);
    await page.getByLabel('Sehenswürdigkeiten').selectOption('Elefantental');
    await expect(readout(page)).toContainText('0.2925 + 0.0149i · 217×');
    await page.getByLabel('Sehenswürdigkeiten').selectOption('Tiefe Spirale');
    await page.getByRole('button', { name: 'Vergrößern' }).click();
    const stopped = await readout(page).textContent();
    await page.waitForTimeout(400);
    expect((await readout(page).textContent())?.split(' · ')[1]).toBe(stopped?.split(' · ')[1]);
    await page.close();
});

test('speichert ein Bild in 4K', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Dauert je Gerät mehrere Sekunden, einmal genügt');
    test.slow();
    await tab(page, 'Daten');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Bild in 4K speichern' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('fraktal-mandelbrot-4k.png');
    const content = await readFile(await file.path());
    expect(content.subarray(1, 4).toString()).toBe('PNG');
    expect(content.readUInt32BE(16)).toBe(3840);
    await expect(page.getByRole('button', { name: 'Bild in 4K speichern' })).toBeEnabled();
});

test('kehrt nach dem Aus- und Einschalten zur Grundeinstellung zurück', async ({ page }) => {
    await page.getByLabel('Sehenswürdigkeiten').selectOption('Dendrit');
    await page.getByLabel('Färbung').selectOption('relief');
    await tab(page, 'Daten');
    await page.locator('#power').click();
    await page.locator('#power').click();
    await openTab(page, 'FRAC');
    await expect(kind(page)).toHaveValue('mandelbrot');
    await expect(page.getByLabel('Färbung')).toHaveValue('smooth');
    await ready(page);
    await expect(readout(page)).toHaveText(/^−0\.65 \+ 0i · 1× · \d+ It\.$/);
});

for (const theme of ['dark', 'light'] as const) {
    test(`Punkt und Daten sind barrierefrei (${theme})`, async ({ page }) => {
        if (theme === 'light') await page.locator('#theme-toggle').click();
        await tapAt(page, -0.12, 0.745);
        await expect(message(page)).toContainText('Periode 3');
        await expectAccessible(page);
        for (const name of ['Punkt', 'Daten']) {
            await tab(page, name);
            await expectAccessible(page);
        }
    });
}
