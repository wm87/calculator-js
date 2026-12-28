import { expect, type Page } from '@playwright/test';
import { expectAccessible, openTab, test } from './test.ts';

test.beforeEach(async ({ page }) => {
    await openTab(page, 'TRIG');
    await page.locator('[data-trig-input]').waitFor();
});

/** Mittelpunkt und Radius des Einheitskreises auf dem Bildschirm */
async function circleOf(page: Page): Promise<{ x: number; y: number; radius: number }> {
    const box = await page.locator('.circle-outline').boundingBox();
    if (box === null) throw new Error('Einheitskreis fehlt');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, radius: box.width / 2 };
}

async function pointAt(page: Page, degrees: number): Promise<{ x: number; y: number }> {
    const { x, y, radius } = await circleOf(page);
    const radians = (degrees * Math.PI) / 180;
    return { x: x + radius * Math.cos(radians), y: y - radius * Math.sin(radians) };
}

test('behält die leere Ergebniszeile für Vorleseprogramme im Dokument', async ({ page }) => {
    const headline = page.locator('.trig-headline');
    await page.locator('[data-trig-input]').fill('');
    await expect(headline).toBeEmpty();
    // Aus einem verborgenen Bereich würde das nächste Ergebnis nicht vorgelesen.
    await expect(headline).not.toHaveCSS('display', 'none');
    await expect(headline).toHaveCSS('visibility', 'visible');
});

test('zeigt weit außen liegende Lösungen dort, wohin der Zeiger weist', async ({ page }) => {
    for (const source of ['x − 10^19 = 0', 'x + 1 = 10^309', 'x − 10^400 = 0']) {
        await page.locator('[data-trig-input]').fill(source);
        await expect(page.locator('.trig-values')).toBeVisible();
        const solution = await page.locator('.circle-solution').boundingBox();
        const point = await page.locator('.circle-point').boundingBox();
        if (solution === null || point === null) throw new Error('Punkt fehlt');
        expect(solution.x + solution.width / 2).toBeCloseTo(point.x + point.width / 2, 0);
        expect(solution.y + solution.height / 2).toBeCloseTo(point.y + point.height / 2, 0);
    }
});

test('bietet unter Werten und Dreieck das Ergebnis zum Kopieren an', async ({ page }) => {
    await page.locator('[data-trig-input]').fill('tan(x) = 1');
    for (const panel of ['values', 'triangle']) {
        await page.locator(`#trig-tab-${panel}`).click();
        if (panel === 'triangle') {
            for (const part of ['a', 'b', 'c']) {
                await page.locator(`[data-trig-part="${part}"]`).fill('5');
            }
        }
        const keys = page.locator(`#trig-panel-${panel} .report-export button`);
        await expect(keys).toHaveText(['Text', 'LaTeX']);
        for (const key of await keys.all()) {
            await key.scrollIntoViewIfNeeded();
            const { width = 0, height = 0 } = (await key.boundingBox()) ?? {};
            expect(Math.min(width, height)).toBeGreaterThanOrEqual(24);
        }
        await expectAccessible(page);
    }
});

test('dreht den Winkel im Einheitskreis durch Ziehen', async ({ page }) => {
    await page.locator('[data-trig-input]').fill('sin(0)');
    const circle = await page.locator('.unit-circle').boundingBox();
    const slider = page.getByRole('slider', { name: 'Winkel im Einheitskreis' });
    const start = await slider.locator('.circle-point').boundingBox();
    if (circle === null || start === null) throw new Error('Einheitskreis fehlt');
    const [centerX, centerY] = [circle.x + circle.width / 2, circle.y + circle.height / 2];
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(centerX + 40, centerY - 40, { steps: 4 });
    await page.mouse.move(centerX - 1, centerY - 60, { steps: 4 });
    await expect(slider).toHaveAttribute('aria-valuetext', '90°, auf einer Achse');
    await page.mouse.up();
    await page.mouse.move(centerX - 60, centerY);
    // Eine eingegebene Winkelfunktion bleibt beim Drehen stehen.
    await expect(page.locator('[data-trig-input]')).toHaveValue('sin(90)');
    await expect(page.locator('[data-trig-result]')).toContainText('1');

    await slider.press('PageUp');
    await expect(page.locator('[data-trig-input]')).toHaveValue('sin(105)');
});

test('folgt dem Finger um den Einheitskreis', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'braucht einen Touchscreen');
    const client = await page.context().newCDPSession(page);
    const touch = async (type: 'touchEnd' | 'touchMove' | 'touchStart', degrees: number) => {
        const { x, y } = await pointAt(page, degrees);
        const touchPoints = type === 'touchEnd' ? [] : [{ x, y }];
        await client.send('Input.dispatchTouchEvent', { type, touchPoints });
    };
    await touch('touchStart', 30);
    for (let degrees = 35; degrees <= 120; degrees += 5) await touch('touchMove', degrees);
    await expect(page.locator('[data-trig-input]')).toHaveValue('120');
    await touch('touchEnd', 120);
    await expect(page.locator('[data-trig-input]')).toHaveValue('120');
});

test('dreht ohne gedrückte Taste nicht weiter', async ({ page, isMobile }) => {
    test.skip(isMobile, 'braucht eine Maus');
    const move = async (degrees: number) => {
        const { x, y } = await pointAt(page, degrees);
        await page.mouse.move(x, y, { steps: 3 });
    };
    await move(30);
    await page.mouse.down();
    await move(50);
    await expect(page.locator('[data-trig-input]')).toHaveValue('50');
    // Das Kontextmenü nimmt der linken Taste den Zugriff auf den Zeiger.
    await page.mouse.down({ button: 'right' });
    await page.mouse.up({ button: 'right' });
    await page.mouse.move(5, 5);
    await page.mouse.up();
    await move(50);
    await move(80);
    await expect(page.locator('[data-trig-input]')).toHaveValue('50');
});

for (const [name, viewport] of [
    ['üblichen Fenster', null],
    // Laptop mit 1366 × 768 Punkten und den Leisten des Browsers
    ['niedrigen Fenster', { width: 1366, height: 625 }],
    ['kleinen Telefon', { width: 320, height: 568 }],
    ['Telefon im Querformat', { width: 844, height: 390 }],
    ['kleinen Telefon im Querformat', { width: 640, height: 360 }],
    ['schmalen zweispaltigen Fenster', { width: 660, height: 480 }],
] as const) {
    test(`hält den Kreis beim Drehen an seinem Platz, im ${name}`, async ({ page }) => {
        if (viewport !== null) await page.setViewportSize(viewport);
        const input = page.locator('[data-trig-input]');
        await input.fill('40');
        const expected = await circleOf(page);
        const handle = await page.locator('.circle-hit').boundingBox();
        expect(handle?.height).toBeGreaterThanOrEqual(24);
        for (const angle of ['15', '18', '30', '36', '45', '60', '75', '90', '200']) {
            await input.fill(angle);
            const { x, y, radius } = await circleOf(page);
            expect(Math.abs(x - expected.x), angle).toBeLessThan(0.5);
            expect(Math.abs(y - expected.y), angle).toBeLessThan(0.5);
            expect(Math.abs(radius - expected.radius), angle).toBeLessThan(0.5);
        }
    });
}

test('zeigt in niedrigen Fenstern ein brauchbar hohes Ergebnis', async ({ page }) => {
    for (const [width, height] of [
        [844, 390],
        [932, 430],
        [1280, 500],
        [1280, 560],
        [1366, 650],
        [1366, 661],
        [1280, 680],
        [700, 700],
    ] as const) {
        await page.setViewportSize({ width, height });
        const panel = await page.locator('#trig-panel-circle').boundingBox();
        expect(panel?.height, `${width} × ${height}`).toBeGreaterThan(200);
        await expect(page.locator('.unit-circle')).toBeInViewport({ ratio: 1 });
    }
});

const LONG_SUM = Array.from(
    { length: 30 },
    (_, index) => `sin(${index + 1})·cos(${index + 2})`,
).join('+');

test('lässt unter einem langen Ergebnis Platz für die Reiter', async ({ page }) => {
    const headline = page.locator('[data-trig-result]');
    for (const [width, height, source] of [
        [320, 568, 'sin(x) = 1/3'],
        [320, 568, 'cos(7x)=0.3+x/1000'],
        [360, 640, 'x·sin(x) = 1'],
        [375, 553, 'sin(3x) = 1/3'],
        [568, 320, 'x·sin(x) = 1'],
        [844, 390, 'x·sin(x) = 1'],
        [1280, 900, LONG_SUM],
    ] as const) {
        const name = `${source.slice(0, 18)} bei ${width} × ${height}`;
        await page.setViewportSize({ width, height });
        await page.locator('[data-trig-input]').fill(source);
        for (const tab of ['Kreis', 'Werte', 'Rechenweg']) {
            await page.getByRole('tab', { name: tab }).click();
            const panel = await page.getByRole('tabpanel', { name: tab }).boundingBox();
            expect(panel?.height, `${tab}: ${name}`).toBeGreaterThanOrEqual(70);
        }
        // Es rollen nur Ergebniszeile und Bereich, nicht noch die ganze Ansicht.
        const excess = await page
            .locator('#view4')
            .evaluate((view) => view.scrollHeight - view.clientHeight);
        expect(excess, name).toBeLessThanOrEqual(0);
        // Auch das Ende der Ergebniszeile ist zu erreichen, ohne Maus mit der Tastatur.
        const isReachable = await headline.evaluate((element) => {
            const isScrolling = element.scrollHeight > element.clientHeight + 1;
            element.scrollTop = element.scrollHeight;
            const end = element.lastElementChild?.getBoundingClientRect().bottom ?? Infinity;
            const isShown = end <= element.getBoundingClientRect().bottom + 1;
            return isShown && isScrolling === (element.tabIndex === 0);
        });
        expect(isReachable, name).toBe(true);
    }
});

test('nennt das Winkelmaß auch dort, wo seine Tasten aus dem Bild gerollt sind', async ({
    page,
}) => {
    await page.locator('[data-trig-unit="RAD"]').first().click();
    for (const [width, height] of [
        [390, 664],
        [320, 568],
        [844, 390],
        [1280, 900],
    ] as const) {
        await page.setViewportSize({ width, height });
        for (const tab of ['Kreis', 'Rechenweg']) {
            await page.getByRole('tab', { name: tab }).click();
            const unit = page.locator('[data-trig-angle]');
            await expect(unit).toHaveText('RAD');
            await expect(unit).toBeInViewport({ ratio: 1 });
        }
    }
});

test('schneidet neben dem Kreis keine Zahl ab', async ({ page }) => {
    const input = page.locator('[data-trig-input]');
    for (const [width, height] of [
        [1280, 900],
        [390, 844],
        [320, 568],
        [640, 360],
    ] as const) {
        await page.setViewportSize({ width, height });
        for (const [unit, sources] of [
            ['DEG', ['sin(x) = 1/3', '162', '216', '90.0000000000001', 'x·sin(x) = 1', '1E-9']],
            ['GON', ['tan(x) = 2', '359.876', '180', '0.00000000002', '0.0147166872894']],
            ['RAD', ['cos(x) = 1/3', 'π+1/1000000000', 'sin(10^15)', '7π/12']],
        ] as const) {
            await page.locator(`[data-trig-unit="${unit}"]`).first().click();
            for (const source of sources) {
                await input.fill(source);
                const cut = await page
                    .locator('#trig-panel-circle')
                    .evaluate((panel) => [
                        ...(panel.scrollWidth > panel.clientWidth ? ['Bereich rollt quer'] : []),
                        ...[...panel.querySelectorAll('.trig-values dd')]
                            .filter((value) => value.scrollWidth > value.clientWidth)
                            .map(({ textContent }) => textContent),
                    ]);
                expect(cut, `${source} (${unit}) bei ${width} × ${height}`).toEqual([]);
            }
        }
    }
});

test('zeigt auch in schmalen Anzeigen Zahlen mit allen Ziffern, ohne quer zu rollen', async ({
    page,
}) => {
    const excessOf = (tab: string): Promise<number> =>
        page
            .getByRole('tabpanel', { name: tab })
            .evaluate((panel) => panel.scrollWidth - panel.clientWidth);
    for (const [width, height] of [
        [320, 568],
        [360, 640],
        [640, 360],
        [1280, 900],
    ] as const) {
        await page.setViewportSize({ width, height });
        await page.getByRole('tab', { name: 'Werte' }).click();
        await page.locator('[data-trig-input]').fill('90.0000000000001');
        expect(await excessOf('Werte'), `Werte bei ${width} × ${height}`).toBe(0);
        await page.getByRole('tab', { name: 'Dreieck' }).click();
        for (const [part, value] of [
            ['a', '123456.789'],
            ['b', '123457.123'],
            ['c', '3.3333'],
        ] as const) {
            await page.locator(`[data-trig-part="${part}"]`).fill(value);
        }
        expect(await excessOf('Dreieck'), `Dreieck bei ${width} × ${height}`).toBe(0);
    }
});

test('zeigt im Verlauf auch lange Rechnungen und Ergebnisse vollständig', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const source of ['2^100', 'sin(Ans)', 'sin(x) = 1/3']) {
        await page.locator('[data-trig-input]').fill(source);
        await page.locator('#execute').click();
    }
    await page.getByRole('tab', { name: 'Werte' }).click();
    await page.locator('#view4 summary').click();
    const damaged = await page.locator('#view4 details li button').evaluateAll((rows) =>
        rows
            .filter((row) => {
                const [title, result] = [...row.children];
                if (title === undefined || result === undefined) return true;
                const [first, second] = [title, result].map((part) => part.getBoundingClientRect());
                const isCovered =
                    first !== undefined &&
                    second !== undefined &&
                    first.right > second.left &&
                    first.bottom > second.top + 1;
                return (
                    isCovered || [title, result].some((part) => part.scrollWidth > row.clientWidth)
                );
            })
            .map(({ textContent }) => textContent),
    );
    expect(damaged).toEqual([]);
});

test('hält mit der Tabulatortaste nur an Bedienbarem und an rollenden Bereichen', async ({
    page,
}) => {
    await page.locator('[data-trig-input]').fill('sin(x) = 1/2');
    await page.getByRole('tab', { name: 'Kreis' }).focus();
    const stops: string[] = [];
    for (let step = 0; step < 6; step++) {
        const stop = await page.evaluate(() => {
            const element = document.activeElement;
            if (element === null || element.closest('#view4') === null) return null;
            const isPlain = element.matches('button, input, summary');
            return element.getAttribute('role') ?? (isPlain ? 'bedienbar' : element.localName);
        });
        if (stop === null) break;
        stops.push(stop);
        await page.keyboard.press('Tab');
    }
    expect(stops).toEqual(['tab', 'tabpanel', 'slider']);
});

test('hält den Winkel unter dem Finger, auch wenn das Ergebnis eine zweite Zeile braucht', async ({
    page,
    isMobile,
}) => {
    // Auf voller Breite passte das Ergebnis in manchen Schriften in eine Zeile.
    if (!isMobile) await page.setViewportSize({ width: 521, height: 600 });
    const input = page.locator('[data-trig-input]');
    const headline = page.locator('[data-trig-result]');
    await input.fill('2·sin(33)+1');
    const { x, y, radius } = await circleOf(page);
    const { height = 0 } = (await headline.boundingBox()) ?? {};
    const move = async (degrees: number) => {
        const radians = (degrees * Math.PI) / 180;
        await page.mouse.move(x + radius * Math.cos(radians), y - radius * Math.sin(radians));
    };
    await move(33);
    await page.mouse.down();
    for (const degrees of [35, 36, 36.2, 35.8, 36, 37]) {
        await move(degrees);
        await expect(input).toHaveValue(`2·sin(${Math.round(degrees)})+1`);
        if (degrees !== 36) continue;
        // Nur so prüft der Test etwas: 2·sin(36°) + 1 steht mit einer Wurzel in der Wurzel da.
        expect((await headline.boundingBox())?.height).toBeGreaterThan(height + 10);
    }
    await page.mouse.up();
});

test('ersetzt den Startwert mit der ersten Taste', async ({ page }) => {
    const input = page.locator('[data-trig-input]');
    await expect(input).toHaveValue('30');
    await page.locator('[data-trig-insert="sin("]').click();
    for (const key of ['4', '5', ')']) await page.locator(`.btn[data-value="${key}"]`).click();
    await expect(input).toHaveValue('sin(45)');
});

test('zeigt exakte Werte und alle Lösungen', async ({ page }) => {
    await page.locator('[data-trig-input]').fill('2·sin(x)² = 1');
    await expect(page.locator('.circle-solution')).toHaveCount(4);
    await page.locator('[data-trig-input]').fill('cos(30)');
    await expect(page.locator('[data-trig-result] msqrt')).toBeVisible();
});

test('zeichnet beide Dreiecke zu SSW', async ({ page }) => {
    await page.getByRole('tab', { name: 'Dreieck' }).click();
    await page.getByRole('button', { name: 'zwei Lösungen' }).click();
    const figure = page.getByRole('img', { name: /^Dreieck mit a = 5, b = 8/ });
    await expect(figure).toHaveAccessibleName(/c ≈ 9\.928/);
    await page.getByRole('button', { name: 'Lösung 2' }).click();
    await expect(figure).toHaveAccessibleName(/c ≈ 3\.928/);
    expect(await areLabelsInside(page)).toBe(true);
});

/** Ob keine Beschriftung aus der Zeichnung ragt */
const areLabelsInside = (page: Page) =>
    page.locator('.triangle-figure').evaluate((svg) => {
        const frame = svg.getBoundingClientRect();
        return [...svg.querySelectorAll('text')]
            .map((label) => label.getBoundingClientRect())
            .every(
                ({ left, right, top, bottom }) =>
                    left >= frame.left &&
                    right <= frame.right &&
                    top >= frame.top &&
                    bottom <= frame.bottom,
            );
    });

test('zeichnet auch extreme Dreiecke vollständig', async ({ page }) => {
    await page.getByRole('tab', { name: 'Dreieck' }).click();
    for (const [a, b, c] of [
        ['1.234E-170', '1.345E-170', '1.456E-170'],
        ['1E-30', '1', '1'],
        ['123456', '123457', '3'],
    ] as const) {
        for (const [part, value] of Object.entries({ a, b, c })) {
            await page.locator(`[data-trig-part="${part}"]`).fill(value);
        }
        await expect(page.locator('.triangle-figure')).toBeVisible();
        expect(await areLabelsInside(page), a).toBe(true);
    }
});

test('beschriftet auch schmale Dreiecke ohne Überdeckung', async ({ page }) => {
    await page.getByRole('tab', { name: 'Dreieck' }).click();
    for (const [a, b, c] of [
        ['8', '9', '2'],
        ['10', '10', '1'],
        ['100', '99', '3'],
        ['1', '9.5', '10'],
        ['10', '1', '10'],
        ['5', '5', '9.99'],
        ['1/7', '1/√3', '1/√2'],
        ['69', '3.2', '66'],
    ] as const) {
        for (const [part, value] of Object.entries({ a, b, c })) {
            await page.locator(`[data-trig-part="${part}"]`).fill(value);
        }
        const covered = await page.locator('.triangle-figure').evaluate((svg) => {
            const labels = [...svg.querySelectorAll('text')].map((label) => ({
                name: label.textContent,
                box: label.getBBox(),
            }));
            return labels.flatMap(({ name, box }, index) =>
                labels
                    .slice(index + 1)
                    .filter(
                        ({ box: other }) =>
                            box.x < other.x + other.width &&
                            other.x < box.x + box.width &&
                            box.y < other.y + other.height &&
                            other.y < box.y + box.height,
                    )
                    .map((other) => `${name} und ${other.name}`),
            );
        });
        expect(covered, `${a}, ${b}, ${c}`).toEqual([]);
        expect(await areLabelsInside(page), a).toBe(true);
    }
});

for (const theme of ['dark', 'light'] as const) {
    // Eine lange Ergebniszeile rollt und muss dann mit der Tastatur zu erreichen sein.
    for (const [tab, source] of [
        ['Kreis', LONG_SUM],
        ['Werte', 'sin(930)'],
        ['Rechenweg', 'sin(930)'],
        ['Dreieck', 'sin(930)'],
    ] as const) {
        test(`${tab} ist barrierefrei (${theme})`, async ({ page }) => {
            if (theme === 'light') await page.locator('#theme-toggle').click();
            await page.locator('[data-trig-input]').fill(source);
            await page.locator('#execute').click();
            await page.getByRole('tab', { name: tab }).click();
            if (tab === 'Dreieck') {
                await page.getByRole('button', { name: 'zwei Lösungen' }).click();
            }
            for (const details of await page.locator('#view4 summary:visible').all()) {
                await details.click();
            }
            await expectAccessible(page);
        });
    }
}
