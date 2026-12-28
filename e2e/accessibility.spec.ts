import { expect, type Locator, type Page } from '@playwright/test';
import { enlargeText, openTab, settle, test } from './test.ts';

const MODES = ['STD', 'MAT', 'BIN', 'PLOT', 'ANA', 'TRIG', 'CONV', 'FRAC'] as const;

/** Bedienelemente, deren Mitte ein Klick nicht trifft */
const unreachable = (page: Page): Promise<string[]> =>
    page.locator('main').evaluate((main) =>
        [...main.querySelectorAll('button, input, select, textarea')]
            .filter((control) => control.checkVisibility())
            .filter((control) => {
                control.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                const { left, top, width, height } = control.getBoundingClientRect();
                const hit = document.elementFromPoint(left + width / 2, top + height / 2);
                return hit === null || !control.contains(hit);
            })
            .map((control) => control.textContent.trim() || (control.ariaLabel ?? control.id)),
    );

const heightOf = (page: Page, selector: string): Promise<number> =>
    page.locator(selector).evaluate((element) => element.getBoundingClientRect().height);

const pageSize = (page: Page): Promise<{ width: number; height: number }> =>
    page.evaluate(() => {
        const { scrollWidth, scrollHeight } = document.documentElement;
        return { width: scrollWidth, height: scrollHeight };
    });

/** Beschriftungen, die breiter sind als ihre Taste */
const cutLabels = (page: Page): Promise<string[]> =>
    page.locator('main').evaluate((main) =>
        [...main.querySelectorAll<HTMLElement>('[role="tab"], #submenu button, .btn')]
            .filter((control) => control.checkVisibility())
            .filter(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth)
            .map(({ textContent }) => textContent.trim()),
    );

/** Textfelder im Untermenü mit der Zahl der Ziffern, die hineinpassen */
const roomInFields = (page: Page): Promise<{ name: string; isLong: boolean; digits: number }[]> =>
    page.locator('#submenu').evaluate((menu) => {
        const context = document.createElement('canvas').getContext('2d');
        return [...menu.querySelectorAll('input')]
            .filter((field) => field.checkVisibility())
            .map((field) => {
                const { font, paddingLeft, paddingRight } = getComputedStyle(field);
                if (context !== null) context.font = font;
                const padding = Number.parseFloat(paddingLeft) + Number.parseFloat(paddingRight);
                const digit = context?.measureText('0').width ?? Infinity;
                return {
                    name: field.ariaLabel ?? field.id,
                    // Ein Ausdruck braucht mehr Platz als eine Zahl; nur er hat ein Beispiel im Feld.
                    isLong: field.placeholder !== '',
                    digits: (field.clientWidth - padding) / digit,
                };
            });
    });

test.describe('Kleine Fenster', () => {
    test.beforeEach(({ isMobile }) => {
        test.skip(isMobile, 'Die Fenstergröße bestimmt der Test selbst');
        // Acht Moduswechsel je Größe passen auf ausgelasteten Rechnern nicht in die übliche Zeit.
        test.slow();
    });

    for (const [width, height, name] of [
        [1366, 650, 'Notebook'],
        [1280, 710, 'höchstes Fenster mit zwei Spalten'],
        [700, 641, 'fast quadratisches Fenster'],
        [540, 600, 'schmales niedriges Fenster'],
        [521, 520, 'schmalstes mit zwei Zeilen für Stelle und Grenzen'],
        [521, 480, 'gerade kein Telefon mehr'],
        [1000, 600, 'niedriges Fenster'],
        [960, 540, '1920 × 1080 mit 200 % Zoom'],
        [844, 390, 'Telefon im Querformat'],
        [720, 450, '1440 × 900 mit 200 % Zoom'],
        [640, 400, '1280 × 800 mit 200 % Zoom'],
        [640, 360, 'kleines Telefon im Querformat'],
    ] as const) {
        test(`zeigen Anzeige und Tasten zugleich: ${name}`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            for (const mode of MODES) {
                await openTab(page, mode);
                await expect(page.locator('#submenu')).toBeVisible();
                const place = `${mode} bei ${width} × ${height}`;
                expect(await heightOf(page, '#content-wrapper'), place).toBeGreaterThan(145);
                expect(await pageSize(page), place).toEqual({ width, height });
                expect(await unreachable(page), place).toEqual([]);
                for (const { name: field, isLong, digits } of await roomInFields(page)) {
                    expect(digits, `${field}, ${place}`).toBeGreaterThan(isLong ? 12 : 5);
                }
            }
        });
    }

    for (const [width, height, name] of [
        [320, 256, '1280 × 1024 mit 400 % Zoom'],
        [560, 320, 'sehr kleines Telefon im Querformat'],
        [530, 420, 'schmal und niedrig'],
    ] as const) {
        test(`rollen, statt etwas abzuschneiden: ${name}`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            for (const mode of MODES) {
                await openTab(page, mode);
                await expect(page.locator('#submenu')).toBeVisible();
                const place = `${mode} bei ${width} × ${height}`;
                expect(await heightOf(page, '#content-wrapper'), place).toBeGreaterThan(195);
                expect((await pageSize(page)).width, place).toBe(width);
                expect(await unreachable(page), place).toEqual([]);
            }
        });
    }

    // Bei 521 ist die Anzeige am schmalsten; bei 640 gelten die Regeln für große Schrift nicht mehr.
    for (const width of [521, 640]) {
        test(`zeigen ANS mit allen Ziffern bei ${width} Pixeln Breite`, async ({ page }) => {
            await page.setViewportSize({ width, height: 600 });
            await page.locator('#display').fill('√2');
            await page.locator('#execute').click();
            const store = await page.locator('.std-store').boundingBox();
            const answer = await page.locator('[data-std-ans]').boundingBox();
            const right = (box: typeof store): number => (box?.x ?? NaN) + (box?.width ?? NaN);
            expect(right(answer)).toBeLessThanOrEqual(right(store));
        });
    }

    test('lassen in PLOT Platz für die Stelle x', async ({ page }) => {
        await page.setViewportSize({ width: 521, height: 600 });
        await openTab(page, 'PLOT');
        await page.locator('[data-plot-expr]').fill('x²');
        await page.locator('#execute').click();
        const field = await page.locator('[data-plot-inspect-x]').boundingBox();
        expect(field?.width).toBeGreaterThan(100);
    });

    for (const [width, height] of [
        [320, 568],
        [390, 844],
        [430, 932],
        [500, 1000],
    ] as const) {
        test(`füllt das Gerät auf Telefonen ganz: ${width} × ${height}`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            for (const mode of MODES) {
                await openTab(page, mode);
                const box = await page.locator('#calculator').boundingBox();
                expect(box, mode).toEqual({ x: 0, y: 0, width, height });
            }
        });
    }

    for (const [width, height, percent] of [
        [640, 400, 130],
        [640, 400, 200],
        [560, 320, 200],
        [521, 600, 200],
        // Tasten knapp unter und über der Breite, ab der ihre Schrift mitwächst
        [521, 640, 150],
        [654, 700, 200],
        [320, 568, 110],
        [320, 568, 200],
    ] as const) {
        test(`bleiben mit ${percent} % Schrift bedienbar: ${width} × ${height}`, async ({
            page,
        }) => {
            await page.setViewportSize({ width, height });
            await enlargeText(page, percent);
            for (const mode of MODES) {
                await openTab(page, mode);
                await expect(page.locator('#submenu')).toBeVisible();
                expect(await cutLabels(page), mode).toEqual([]);
                expect(await unreachable(page), mode).toEqual([]);
                expect((await pageSize(page)).width, mode).toBe(width);
            }
        });
    }

    test('lassen mitlesen, was die Tasten schreiben', async ({ page }) => {
        await page.setViewportSize({ width: 640, height: 400 });
        for (const key of ['7', '×', '8']) {
            await page.getByRole('button', { name: key, exact: true }).click();
        }
        await expect(page.locator('[data-std-preview]')).toBeInViewport({ ratio: 1 });
        await expect(page.locator('#display')).toBeInViewport({ ratio: 1 });
        await page.locator('#execute').click();
        await expect(page.getByRole('log')).toBeInViewport();
        await page.getByRole('tab', { name: 'Details' }).click();
        await expect(page.getByRole('tabpanel', { name: 'Details' })).toContainText('56');
    });
});

test('bricht bei doppelter Schriftgröße um, statt abzuschneiden', async ({ page }) => {
    test.slow();
    await enlargeText(page, 200);
    for (const mode of MODES) {
        await openTab(page, mode);
        await expect(page.locator('#submenu')).toBeVisible();
        expect(await cutLabels(page), mode).toEqual([]);
        expect(await unreachable(page), mode).toEqual([]);
        expect((await pageSize(page)).width, mode).toBe(page.viewportSize()?.width);
        expect(await heightOf(page, '#content-wrapper'), mode).toBeGreaterThan(400);
    }
    // Auch Umschalter innerhalb der Anzeige wachsen mit.
    await openTab(page, 'MAT');
    await page.locator('[data-matrix-operation="inverse"]').click();
    const size = await page
        .locator('.segmented button')
        .first()
        .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    expect(size).toBeGreaterThan(20);
});

test('stellt bei doppelter Schriftgröße Bezeichnungen über ihre Werte', async ({ page }) => {
    await enlargeText(page, 200);
    /** Schmalster Wert in Schriftgrößen und wie weit der Bereich seitlich rollt */
    const measure = () =>
        page.locator('.report-result:visible').evaluate((panel) => {
            const values = [...panel.querySelectorAll('.report-facts dd')];
            return {
                width: Math.min(
                    ...values.map(
                        (value) =>
                            value.getBoundingClientRect().width /
                            Number.parseFloat(getComputedStyle(value).fontSize),
                    ),
                ),
                hidden: panel.scrollWidth - panel.clientWidth,
            };
        });
    await openTab(page, 'FRAC');
    await page.locator('#fractal-canvas[aria-busy="false"]').waitFor();
    await page.getByRole('tab', { name: 'Daten' }).click();
    await expect(page.locator('.report-facts:visible')).toContainText('Perioden');
    for (const expected of ['Daten', 'Werte']) {
        if (expected === 'Werte') {
            await openTab(page, 'TRIG');
            await page.locator('[data-trig-input]').fill('sin(210)');
            await page.locator('#execute').click();
            await page.getByRole('tab', { name: 'Werte' }).click();
        }
        const { width, hidden } = await measure();
        expect(width, expected).toBeGreaterThan(10);
        expect(hidden, expected).toBeLessThanOrEqual(0);
    }
});

test('zeigt den Fokusring auch am Rand rollender Bereiche ganz', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Bedienung mit der Tastatur');
    await page.setViewportSize({ width: 500, height: 900 });
    await openTab(page, 'CONV');
    await page.getByRole('tab', { name: 'Tabelle' }).click();
    const panel = page.locator('#conv-panel-table');
    await panel.focus();
    /** Wie weit der Ring um das fokussierte Element über den Bereich hinausragt */
    const cut = () =>
        panel.evaluate((area) => {
            const { activeElement } = document;
            if (activeElement === null || activeElement === area) return 0;
            const { outlineWidth, outlineOffset } = getComputedStyle(activeElement);
            const ring = Number.parseFloat(outlineWidth) + Number.parseFloat(outlineOffset);
            const [inner, outer] = [activeElement, area].map((each) =>
                each.getBoundingClientRect(),
            );
            if (inner === undefined || outer === undefined) return 0;
            const top = outer.top + area.clientTop - (inner.top - ring);
            const bottom = inner.bottom + ring - (outer.top + area.clientTop + area.clientHeight);
            return Math.max(0, top, bottom);
        });
    for (const key of ['Tab', 'Shift+Tab']) {
        for (let step = 0; step < 16; step += 1) {
            await page.keyboard.press(key);
            expect(await cut(), `${key} ${step}`).toBeLessThanOrEqual(0.5);
        }
    }
    expect(
        await panel.evaluate(({ scrollHeight, clientHeight }) => scrollHeight > clientHeight),
    ).toBe(true);
});

/** Hintergrund, Schrift und Rahmen, woran man eine Auswahl erkennen kann */
const looksOf = (locator: Locator): Promise<{ background: string; border: number }> =>
    locator.evaluate((element) => {
        const { backgroundColor, borderTopWidth } = getComputedStyle(element);
        return { background: backgroundColor, border: Number.parseFloat(borderTopWidth) };
    });

test('zeigt Auswahl und Tasten auch mit erzwungenen Farben', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    const expectDistinct = async (selected: string, other: string) => {
        await settle(page);
        const [chosen, plain] = [
            await looksOf(page.locator(selected).first()),
            await looksOf(page.locator(other).first()),
        ];
        expect(chosen.background, selected).not.toBe(plain.background);
        expect(plain.border, other).toBeGreaterThanOrEqual(1);
    };
    await expectDistinct('.switchView[aria-selected="true"]', '.switchView[aria-selected="false"]');
    await expectDistinct(
        '.report-tabs [aria-selected="true"]',
        '.report-tabs [aria-selected="false"]',
    );
    expect((await looksOf(page.locator('#execute'))).border).toBeGreaterThanOrEqual(1);

    await openTab(page, 'TRIG');
    await expectDistinct('#submenu [aria-pressed="true"]', '#submenu [aria-pressed="false"]');
    await openTab(page, 'BIN');
    await page.locator('[data-radix-width="8"]').click();
    await page.locator('#display').fill('1');
    await page.locator('#execute').click();
    await expectDistinct('#submenu [aria-pressed="true"]', '#submenu [aria-pressed="false"]');
    await expectDistinct('.radix-byte .is-set', '.radix-byte button:not(.is-set)');

    const art = await page.evaluate(() => getComputedStyle(document.body, '::before').display);
    expect(art).toBe('none');
});

test('zeigt falsche Felder auch mit erzwungenen Farben, mit und ohne Fokus', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    const borderOf = (locator: Locator) =>
        locator.evaluate((element) => {
            const { borderTopStyle, borderTopWidth } = getComputedStyle(element);
            return [borderTopStyle, borderTopWidth];
        });
    await openTab(page, 'PLOT');
    const term = page.locator('[data-plot-expr]');
    await term.fill('sin(');
    await term.press('Enter');
    await expect(term).toHaveAttribute('aria-invalid', 'true');
    expect(await borderOf(term)).toEqual(['dashed', '2px']);
    await page.locator('#theme-toggle').focus();
    expect(await borderOf(term)).toEqual(['dashed', '2px']);
    expect(await borderOf(page.locator('[data-plot-min]'))).toEqual(['solid', '1px']);

    await openTab(page, 'MAT');
    const cell = page.locator('.matrix-grid input:visible').nth(1);
    await cell.fill('1+');
    await cell.press('Enter');
    await expect(cell).toHaveAttribute('aria-invalid', 'true');
    // Der Umriss des Fokus liegt innen und verdeckt davon 2 Pixel.
    expect(await borderOf(cell)).toEqual(['dashed', '4px']);
});

test('wechselt mit reduzierter Bewegung ohne Zwischenbild', async ({ page }) => {
    const [now, later] = await page.evaluate(async () => {
        const wrapper = document.querySelector('#content-wrapper');
        const read = () => (wrapper === null ? '' : getComputedStyle(wrapper).backgroundColor);
        document.querySelector<HTMLElement>('#theme-toggle')?.click();
        const first = read();
        await new Promise((resolve) => setTimeout(resolve, 200));
        return [first, read()];
    });
    expect(now).toBe(later);
});

/** Kontrast zweier deckender Farben nach WCAG */
const contrast = (first: string, second: string): number => {
    const luminance = (color: string): number => {
        const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? [])
            .map((part) => Number(part) / 255)
            .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [dark = 0, light = 0] = [luminance(first), luminance(second)].sort((a, b) => a - b);
    return (light + 0.05) / (dark + 0.05);
};

const stylesOf = (locator: Locator) =>
    locator.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
            background: style.backgroundColor,
            border: style.borderTopColor,
            outline: style.outlineColor,
            outlineStyle: style.outlineStyle,
            outlineWidth: Number.parseFloat(style.outlineWidth),
            shadow: style.boxShadow,
            text: style.color,
        };
    });

test.describe('Ränder und Fokus', () => {
    for (const theme of ['dark', 'light'] as const) {
        test.describe(theme, () => {
            const surface = theme === 'dark' ? 'rgb(19, 28, 43)' : 'rgb(255, 255, 255)';
            test.beforeEach(async ({ page }) => {
                if (theme === 'light') await page.locator('#theme-toggle').click();
            });

            test('haben an Eingabefeldern mindestens 3:1', async ({ page }) => {
                await openTab(page, 'TRIG');
                await page.getByRole('tab', { name: 'Dreieck' }).click();
                await settle(page);
                const { border, background } = await stylesOf(page.getByLabel('Seite b'));
                expect(contrast(border, background)).toBeGreaterThanOrEqual(3);
                // Dunkelste bzw. hellste Stelle des Gehäuses neben dem Feld
                const chassis = theme === 'dark' ? 'rgb(20, 25, 32)' : 'rgb(241, 244, 248)';
                expect(contrast(border, chassis)).toBeGreaterThanOrEqual(3);
            });

            test('haben an Matrixzellen mindestens 3:1', async ({ page }) => {
                await openTab(page, 'MAT');
                await settle(page);
                const { border } = await stylesOf(page.locator('.matrix-grid td').first());
                const { background: inside } = await stylesOf(page.locator('.matrix-grid').first());
                const { background: outside } = await stylesOf(
                    page.locator('.matrix-scroll').first(),
                );
                expect(contrast(border, inside)).toBeGreaterThanOrEqual(3);
                expect(contrast(border, outside)).toBeGreaterThanOrEqual(3);
            });

            test('lassen die Zeile der gewählten Einheit lesbar', async ({ page }) => {
                await openTab(page, 'CONV');
                await page.locator('[data-conv-input]').fill('2,5');
                await page.getByRole('tab', { name: 'Tabelle' }).click();
                await settle(page);
                const row = page.getByRole('row', { name: /Kilometer/ });
                await expect(row.getByRole('button')).toHaveAttribute('aria-pressed', 'true');
                const { image, ...colors } = await row.evaluate((element) => {
                    const { backgroundColor, backgroundImage, color } = getComputedStyle(element);
                    return { image: backgroundImage, background: backgroundColor, text: color };
                });
                expect(image).toBe('none');
                expect(contrast(colors.text, colors.background)).toBeGreaterThanOrEqual(4.5);
            });

            test('zeigen den Fokus auf aufklappbaren Überschriften', async ({ page }) => {
                await openTab(page, 'CONV');
                await page.locator('[data-conv-input]').fill('7 l/100 km → mi/gal');
                await page.locator('#execute').click();
                await page.locator('#conv-tab-result').focus();
                const summary = page.locator('#view5 summary');
                for (let step = 0; step < 8; step += 1) {
                    if (await summary.evaluate((element) => element === document.activeElement))
                        break;
                    await page.keyboard.press('Tab');
                }
                await expect(summary).toBeFocused();
                await settle(page);
                const { outline, outlineStyle, outlineWidth } = await stylesOf(summary);
                expect(outlineStyle).toBe('solid');
                expect(outlineWidth).toBeGreaterThanOrEqual(2);
                expect(contrast(outline, surface)).toBeGreaterThanOrEqual(3);
            });

            test('zeigen an falschen Feldern Fehler und Fokus zugleich', async ({ page }) => {
                await openTab(page, 'PLOT');
                const field = page.getByLabel('Funktionen, durch Semikolon');
                await field.fill('x');
                await field.focus();
                await settle(page);
                const valid = await stylesOf(field);
                await field.fill('sin(');
                await field.press('Enter');
                await expect(field).toHaveAttribute('aria-invalid', 'true');
                await settle(page);
                const invalid = await stylesOf(field);
                expect(invalid.outline).toBe(valid.outline);
                expect(invalid.outlineWidth).toBe(valid.outlineWidth);
                expect(invalid.border).not.toBe(valid.border);
                expect(invalid.shadow).toContain('inset');
                expect(contrast(invalid.border, invalid.background)).toBeGreaterThanOrEqual(3);
            });

            test('lassen eine gesperrte gewählte Taste lesbar', async ({ page }) => {
                await openTab(page, 'BIN');
                const sign = page.locator('#submenu [aria-pressed="true"]:disabled');
                const { text } = await stylesOf(sign);
                const plain = await stylesOf(page.locator('[data-radix-insert="XOR"]'));
                expect(text).toBe(plain.text);
            });
        });
    }
});

test.describe('Tippen ohne Bildschirmtastatur', () => {
    const LONG = '123456789+123456789×123456789−123456789+987654321+42';

    for (const [mode, selector] of [
        ['STD', '#display'],
        ['PLOT', '[data-plot-expr]'],
        ['ANA', '[data-calculus-expression]'],
        ['TRIG', '[data-trig-input]'],
        ['CONV', '[data-conv-input]'],
    ] as const) {
        test(`zeigt in ${mode} Ziel, Schreibmarke und das letzte Zeichen`, async ({
            page,
            isMobile,
        }) => {
            test.skip(!isMobile, 'Am Desktop hat das Feld den Fokus');
            await openTab(page, mode);
            const field = page.locator(selector);
            await expect(field).toBeVisible();
            await page.locator('#clear').tap();
            await page.evaluate((text) => {
                for (const value of text) {
                    document.querySelector<HTMLElement>(`.btn[data-value="${value}"]`)?.click();
                }
            }, LONG);
            await expect(field).not.toBeFocused();
            await expect(field).toHaveClass(/is-key-target/);
            const readMark = () =>
                field.evaluate((element: HTMLInputElement | HTMLTextAreaElement) => {
                    const read = (name: string): number =>
                        Number.parseFloat(element.style.getPropertyValue(`--mark-${name}`));
                    return {
                        left: read('left'),
                        top: read('top'),
                        bottom: read('top') + read('height'),
                        // Innerhalb des Rahmens von einem Pixel
                        width: element.offsetWidth - 2,
                        height: element.offsetHeight - 2,
                        hidden: element.scrollWidth - element.clientWidth - element.scrollLeft,
                    };
                });
            const end = await readMark();
            expect(end.hidden).toBeLessThanOrEqual(1);
            expect(end.left).toBeGreaterThan(20);
            expect(end.left).toBeLessThan(end.width);
            expect(end.top).toBeGreaterThanOrEqual(0);
            expect(end.bottom).toBeLessThanOrEqual(end.height + 1);

            // Mitten im Text bleibt zu sehen, was links der Marke gerade getippt wurde.
            await field.evaluate((element: HTMLInputElement) => {
                element.setSelectionRange(9, 9);
            });
            await page.locator('.btn[data-value="7"]').tap();
            const middle = await readMark();
            expect(middle.left).toBeGreaterThan(20);
            expect(middle.left).toBeLessThan(middle.width);
        });
    }

    test('zeigt die Schreibmarke auch nach einem Moduswechsel', async ({ page, isMobile }) => {
        test.skip(!isMobile, 'Am Desktop hat das Feld den Fokus');
        await openTab(page, 'ANA');
        const field = page.locator('[data-calculus-expression]');
        await field.waitFor();
        await page.evaluate((text) => {
            for (const value of text) {
                document.querySelector<HTMLElement>(`.btn[data-value="${value}"]`)?.click();
            }
        }, LONG);
        const read = () =>
            field.evaluate((element: HTMLInputElement) => ({
                mark: Number.parseFloat(element.style.getPropertyValue('--mark-left')),
                width: element.clientWidth,
                scrolled: element.scrollLeft,
            }));
        const before = await read();
        expect(before.scrolled).toBeGreaterThan(20);
        await openTab(page, 'TRIG');
        await expect(field).toBeHidden();
        await openTab(page, 'ANA');
        const after = await read();
        expect(after).toEqual(before);
        expect(after.mark).toBeLessThan(after.width + 10);
    });

    test('hebt die Zielzelle auch mit erzwungenen Farben lesbar hervor', async ({
        page,
        isMobile,
    }) => {
        test.skip(!isMobile, 'Am Desktop hat das Feld den Fokus');
        // Das helle Theme der Seite trifft auf einen dunklen Kontrastmodus.
        await page.locator('#theme-toggle').tap();
        await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' });
        await openTab(page, 'MAT');
        const cell = page.locator('.matrix-grid input:visible').nth(2);
        await cell.tap();
        await page.locator('.btn[data-value="6"]').tap();
        await expect(cell).toHaveClass(/is-key-target/);
        const { background, text, outline } = await stylesOf(cell);
        expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(outline, background)).toBeGreaterThanOrEqual(3);
    });

    test('kennzeichnet auch Zellen und Nebenfelder nach der Taste weiter', async ({
        page,
        isMobile,
    }) => {
        test.skip(!isMobile, 'Am Desktop hat das Feld den Fokus');
        await openTab(page, 'MAT');
        const cell = page.locator('.matrix-grid input:visible').nth(1);
        await cell.tap();
        await page.locator('.btn[data-value="6"]').tap();
        await expect(cell).toHaveClass(/is-key-target/);
        await expect(page.locator('.is-key-target')).toHaveCount(1);

        await openTab(page, 'ANA');
        const bound = page.getByLabel('Obere Grenze b');
        await bound.tap();
        await page.locator('.btn[data-value="3"]').tap();
        await expect(bound).toHaveClass(/is-key-target/);
        await expect(page.locator('.is-key-target')).toHaveCount(1);
        const { outlineStyle, outline } = await stylesOf(bound);
        expect(outlineStyle).toBe('solid');
        expect(contrast(outline, 'rgb(20, 25, 32)')).toBeGreaterThanOrEqual(3);
    });
});
