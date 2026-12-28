import { expect, type Locator, type Page } from '@playwright/test';
import { openTab, test } from './test.ts';

type TouchType = 'touchEnd' | 'touchStart';
type Point = readonly [x: number, y: number];

/** Berührt die Seite mit mehreren Fingern; Playwright selbst kennt nur einen. */
async function createFingers(page: Page) {
    const session = await page.context().newCDPSession(page);
    let points: Point[] = [];
    const send = (type: TouchType | 'touchMove'): Promise<unknown> =>
        session.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: points.map(([x, y], id) => ({ x, y, id })),
        });
    return {
        put: async (point: Point): Promise<void> => {
            points = [...points, point];
            await send('touchStart');
        },
        /** Zieht jeden Finger um seinen Weg weiter. */
        slide: async (...ways: readonly Point[]): Promise<void> => {
            const starts = points;
            for (let step = 1; step <= 10; step += 1) {
                points = starts.map(([x, y], id) => {
                    const [dx, dy] = ways[id] ?? [0, 0];
                    return [x + (dx * step) / 10, y + (dy * step) / 10];
                });
                await send('touchMove');
            }
        },
        /** Hebt alle Finger; der zuletzt aufgesetzte zuerst, wie beim schnellen Tippen. */
        lift: async (): Promise<void> => {
            while (points.length > 0) {
                points = points.slice(0, -1);
                await send('touchEnd');
            }
        },
    };
}

async function centerOf(page: Page, selector: string): Promise<Point> {
    const box = await page.locator(selector).boundingBox();
    if (box === null) throw new Error(`Nicht sichtbar: ${selector}`);
    return [box.x + box.width / 2, box.y + box.height / 2];
}
const digit = (value: string): string => `.btn[data-value="${value}"]`;

test('nimmt überlappende Tipps mit zwei Daumen an', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Berührungen gibt es nur auf dem Telefon');
    const fingers = await createFingers(page);
    for (const pair of ['12', '34', '56', '78']) {
        for (const value of pair) await fingers.put(await centerOf(page, digit(value)));
        await fingers.lift();
    }
    await expect(page.locator('#display')).toHaveValue('12345678');

    // Auch über die Grenze zwischen Untermenü und Tastenfeld
    await page.locator('#clear').tap();
    await fingers.put(await centerOf(page, '[data-std-insert="sin("]'));
    await fingers.put(await centerOf(page, digit('9')));
    await fingers.lift();
    await expect(page.locator('#display')).toHaveValue('sin(9');
});

test('gibt einzelne Tipps nicht doppelt ein und verzeiht ein Verrutschen', async ({
    page,
    isMobile,
}) => {
    test.skip(!isMobile, 'Berührungen gibt es nur auf dem Telefon');
    for (const value of ['1', '1', '2', '2', '+', '3', '3']) await page.locator(digit(value)).tap();
    await expect(page.locator('#display')).toHaveValue('1122+33');
    await page.locator('#execute').tap();
    await expect(page.locator('#display')).toHaveValue('1155');

    await page.locator('#clear').tap();
    const fingers = await createFingers(page);
    const [x, y] = await centerOf(page, digit('5'));
    await fingers.put([x - 14, y]);
    await fingers.slide([28, 0]);
    await fingers.lift();
    await expect(page.locator('#display')).toHaveValue('5');
    // Wer die Taste verlässt, hat sich anders entschieden.
    await fingers.put([x, y]);
    await fingers.slide([0, -150]);
    await fingers.lift();
    await expect(page.locator('#display')).toHaveValue('5');
});

test('zeigt an angetippten Tasten keinen Ring für die Bedienung mit der Tastatur', async ({
    page,
    isMobile,
}) => {
    test.skip(!isMobile, 'Berührungen gibt es nur auf dem Telefon');
    const tap = async (key: Locator): Promise<void> => {
        await key.tap();
        await expect(key).toBeFocused();
        expect(await key.evaluate((element) => element.matches(':focus-visible'))).toBe(false);
    };
    for (const value of ['7', '×', '8']) await tap(page.locator(digit(value)));
    // STD und TRIG bauen ihr Untermenü dabei neu auf und geben den Fokus selbst zurück. Nach einem
    // gewöhnlichen Klick zeigte der Browser den Ring ohnehin nicht, deshalb beginnt die Seite neu.
    for (const mode of ['std', 'trig']) {
        await page.goto(`/#${mode}`);
        await page.reload();
        for (const name of ['cos', '2nd']) {
            await tap(page.locator('#submenu button', { hasText: name }).first());
        }
    }
});

test('tippt nicht beim Aufziehen und Verschieben der Seite', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Berührungen gibt es nur auf dem Telefon');
    /**
     * Sichtbarer Ausschnitt, sobald er zehn Bilder lang stillsteht. Der Browser meldet ihn verspätet,
     * und nach dem Loslassen gleitet er noch weiter; ein Tipp hielte ihn dann nur an.
     */
    const viewport = (): Promise<{ scale: number; left: number; top: number }> =>
        page.evaluate(async () => {
            const read = (): { scale: number; left: number; top: number } => {
                const { visualViewport } = window;
                if (visualViewport === null) throw new Error('visualViewport fehlt');
                const { scale, offsetLeft, offsetTop } = visualViewport;
                return { scale, left: offsetLeft, top: offsetTop };
            };
            let last = read();
            for (let still = 0; still < 10;) {
                await new Promise(requestAnimationFrame);
                const next = read();
                const isSame = JSON.stringify(next) === JSON.stringify(last);
                still = isSame ? still + 1 : 0;
                last = next;
            }
            return last;
        });
    /** Mitte einer Taste, gemessen am sichtbaren Ausschnitt */
    const visibleCenterOf = async (selector: string): Promise<Point> => {
        const { left, top } = await viewport();
        const [x, y] = await page.locator(selector).evaluate((element) => {
            const box = element.getBoundingClientRect();
            return [box.x + box.width / 2, box.y + box.height / 2] as const;
        });
        return [x - left, y - top];
    };
    const fingers = await createFingers(page);
    await fingers.put(await visibleCenterOf(digit('4')));
    await fingers.put(await visibleCenterOf(digit('6')));
    await fingers.slide([-24, 0], [24, 0]);
    await fingers.lift();
    const enlarged = await viewport();
    expect(enlarged.scale).toBeGreaterThan(1);
    await expect(page.locator('#display')).toHaveValue('');

    // Der Ausschnitt folgt dem Finger, der so über derselben Taste bleibt. Liegt er schon am oberen
    // Rand der Seite, geht es nur nach unten.
    const way = enlarged.top > 0 ? 40 : -40;
    await fingers.put(await visibleCenterOf(digit('5')));
    await fingers.slide([0, way]);
    await fingers.lift();
    expect(Math.sign((await viewport()).top - enlarged.top)).toBe(-Math.sign(way));
    await expect(page.locator('#display')).toHaveValue('');
    await fingers.put(await visibleCenterOf(digit('5')));
    await fingers.lift();
    await expect(page.locator('#display')).toHaveValue('5');
});

test('kehrt mit „Zurück“ zum Startmodus zurück', async ({ page }) => {
    await page.evaluate(() => {
        location.hash = '#bin';
    });
    await expect(page.getByRole('tab', { name: 'BIN' })).toHaveAttribute('aria-selected', 'true');
    await page.goBack();
    await expect(page.getByRole('tab', { name: 'STD' })).toHaveAttribute('aria-selected', 'true');
    expect(new URL(page.url()).hash).toBe('');
    await page.evaluate(() => {
        location.hash = '#gibtsnicht';
    });
    await expect.poll(() => new URL(page.url()).hash).toBe('');
});

test('schreibt nach „Zurück“ und „Vorwärts“ gleich weiter', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Auf Telefonen öffnete der Fokus die Bildschirmtastatur');
    const visit = (hash: string) =>
        page.evaluate((next) => {
            location.hash = next;
        }, hash);
    await page.locator('#display').fill('1+1');
    await visit('#ana');
    const term = page.locator('[data-calculus-expression]');
    await expect(term).toBeFocused();
    await visit('#trig');
    await expect(page.locator('[data-trig-input]')).toBeFocused();
    await page.goBack();
    await expect(term).toBeFocused();
    await page.goBack();
    await expect(page.locator('#display')).toBeFocused();
    await page.keyboard.type('789');
    await expect(page.locator('#display')).toHaveValue('1+1789');
    await page.goForward();
    await expect(term).toBeFocused();
});

test('lässt auf dem Telefon beim Zurückgehen die gemeinsame Eingabezeile offen', async ({
    page,
    isMobile,
}) => {
    test.skip(!isMobile, 'Anderswo bekommt das Feld den Fokus ohnehin wieder');
    await page.evaluate(() => {
        location.hash = '#bin';
    });
    const display = page.locator('#display');
    await display.fill('0xF0');
    await expect(page.locator('[data-bit]')).toHaveCount(8);
    await page.goBack();
    await expect(page.getByRole('tab', { name: 'STD' })).toHaveAttribute('aria-selected', 'true');
    await expect(display).toHaveValue('');
    await expect(display).toBeFocused();
});

test('sperrt unlesbare Tasten und meldet Fehler auch Vorleseprogrammen', async ({ page }) => {
    await openTab(page, 'BIN');
    const logarithm = page.getByRole('button', { name: 'log', exact: true });
    await expect(logarithm).toBeDisabled();
    await openTab(page, 'PLOT');
    await expect(logarithm).toBeEnabled();
    const field = page.getByLabel('Funktionen, durch Semikolon');
    await field.fill('sin(');
    await field.press('Enter');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await field.fill('sin(x)');
    await page.getByLabel('Intervall bis').fill('x');
    await field.press('Enter');
    await expect(field).not.toHaveAttribute('aria-invalid');
    await expect(page.getByLabel('Intervall bis')).toHaveAttribute('aria-invalid', 'true');
});

test('bietet nach einem Ladefehler Neuladen an', async ({ page }) => {
    let isBlocked = true;
    await page.route(/matrix-view/, (route) => (isBlocked ? route.abort() : route.continue()));
    page.removeAllListeners('console');
    await openTab(page, 'MAT');
    const reload = page.getByRole('button', { name: 'Neu laden' });
    await expect(reload).toBeVisible();
    // Rot ist erst der Fehler, nicht schon das Laden.
    const colorOf = (selector: string): Promise<string> =>
        page.locator(selector).evaluate((element) => getComputedStyle(element).color);
    const failed = await colorOf('#view1 > .view-status');
    await page.locator('#view1 > .view-status').evaluate((element) => {
        element.classList.add('is-loading');
    });
    expect(await colorOf('#view1 > .view-status')).not.toBe(failed);
    const box = await reload.boundingBox();
    expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(24);
    isBlocked = false;
    await reload.click();
    await expect(page.getByRole('tab', { name: 'MAT' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: 'Ergebnis' })).toBeVisible();
});
