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

test('nimmt Tasten und Tippen gemeinsam zurück und stellt sie wieder her', async ({
    page,
    isMobile,
}) => {
    test.skip(isMobile, 'Auf Telefonen bekommt das Feld keinen Fokus');
    const field = page.getByLabel('Eingabe und Ergebnis');
    const key = (value: string) => page.locator(`.btn[data-value="${value}"]`).click();
    const repeat = async (shortcut: string): Promise<string[]> => {
        const values: string[] = [];
        for (let step = 0; step < 6; step += 1) {
            await page.keyboard.press(shortcut);
            values.push(await field.inputValue());
        }
        return values;
    };
    await field.click();
    await page.keyboard.type('12');
    await key('+');
    await page.keyboard.type('5');
    await page.locator('#backspace').click();
    await key('7');
    await expect(field).toHaveValue('12+7');
    await page.locator('#clear').click();
    await expect(field).toHaveValue('');

    const typed = ['', '1', '12', '12+', '12+5', '12+7'];
    const undone = await repeat('ControlOrMeta+z');
    expect(undone[0]).toBe('12+7');
    expect(undone.at(-1)).toBe('');
    expect(undone.filter((value) => !typed.includes(value))).toEqual([]);
    const redone = await repeat('ControlOrMeta+Shift+z');
    expect(redone).toContain('12+7');
    expect(redone.filter((value) => !typed.includes(value))).toEqual([]);
});

/** Nimmt im Feld alles zurück und stellt es wieder her; nennt jeden Text dazwischen. */
async function rewind(page: Page, selector: string): Promise<string[]> {
    const field = page.locator(selector);
    const seen = new Set<string>();
    await field.click();
    for (const shortcut of ['ControlOrMeta+z', 'ControlOrMeta+Shift+z']) {
        for (let step = 0; step < 5; step += 1) {
            await page.keyboard.press(shortcut);
            seen.add(await field.inputValue());
        }
    }
    return [...seen];
}

/** Tippt etwas und löscht es wieder; beides steht danach im Verlauf des Browsers. */
async function typeAndDelete(page: Page, selector: string): Promise<void> {
    await page.locator(selector).click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('12345');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');
}

test('mischt mit Strg+Z nie den Text verschiedener Modi oder Beispiele', async ({
    page,
    isMobile,
}) => {
    test.skip(isMobile, 'Auf Telefonen bekommt das Feld keinen Fokus');
    await page.locator('#display').click();
    await page.keyboard.type('1+2');
    await openTab(page, 'BIN');
    await page.locator('#display').click();
    await page.keyboard.type('77');
    // Ob Chromium beide Ziffern zu einem Schritt zusammenfasst, hängt vom Tempo ab.
    const rewound = await rewind(page, '#display');
    expect(rewound.filter((value) => value !== '7').sort()).toEqual(['', '77']);
    await openTab(page, 'STD');
    expect(await rewind(page, '#display')).toEqual(['1+2']);

    for (const [mode, selector] of [
        ['ANA', '[data-calculus-expression]'],
        ['CONV', '[data-conv-input]'],
        ['PLOT', '[data-plot-expr]'],
        ['TRIG', '[data-trig-input]'],
        ['BIN', '#display'],
    ] as const) {
        await openTab(page, mode);
        await typeAndDelete(page, selector);
        await page.locator('.report-examples button:visible').first().click();
        const example = await page.locator(selector).inputValue();
        expect(example).not.toBe('');
        expect(await rewind(page, selector), mode).toEqual([example]);
    }
});

test('holt mit Strg+Z nichts aus einem anderen Modus oder von vor dem Ausschalten', async ({
    page,
    isMobile,
}) => {
    test.skip(isMobile, 'Auf Telefonen bekommt das Feld keinen Fokus');
    const display = page.locator('#display');
    const enter = async (text: string): Promise<void> => {
        await display.click();
        await page.keyboard.type(text);
    };
    // Beide Eingabezeilen sind leer.
    await enter('2^3');
    await page.locator('#clear').click();
    await openTab(page, 'BIN');
    expect(await rewind(page, '#display')).toEqual(['']);
    await enter('2^3');
    await page.locator('#clear').click();
    await openTab(page, 'STD');
    expect(await rewind(page, '#display')).toEqual(['']);
    // Beide zeigen denselben Text.
    await enter('12');
    await openTab(page, 'BIN');
    await enter('12');
    await openTab(page, 'STD');
    expect(await rewind(page, '#display')).toEqual(['12']);

    await page.locator('#clear').click();
    await page.locator('#power').click();
    await page.locator('#power').click();
    expect(await rewind(page, '#display')).toEqual(['']);
});

test('nimmt nach dem Laden Getipptes an, ohne dass jemand ins Feld klickt', async ({
    page,
    isMobile,
}) => {
    test.skip(isMobile, 'Dort öffnete der Fokus die Bildschirmtastatur');
    await page.keyboard.type('45');
    await expect(page.locator('#display')).toHaveValue('45');
    await page.goto('/#ana');
    await page.reload();
    await expect(page.locator('[data-calculus-expression]')).toBeFocused();
});

/** Was in der Zwischenablage landete; die echte bleibt dabei unberührt. */
const copySelection = (page: Page, selector: string): Promise<string> =>
    page.locator(selector).evaluate((element) => {
        document.getSelection()?.selectAllChildren(element);
        const clipboardData = new DataTransfer();
        element.dispatchEvent(
            new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }),
        );
        return clipboardData.getData('text/plain');
    });

test('kopiert markierte Formeln mit Wurzel und Bruchstrich', async ({ page }) => {
    await openTab(page, 'TRIG');
    await page.locator('[data-trig-input]').fill('tan(30)');
    await page.locator('#execute').click();
    expect(await copySelection(page, '.trig-headline')).toMatch(/= √\(3\)\/3\s+≈ 0\.57735026919$/);

    await openTab(page, 'STD');
    await page.locator('#display').fill('1/3+1/4');
    await page.locator('#execute').click();
    // Rechnung und Ergebnis stehen im Verlauf untereinander, der Name der Taste ist nicht zu sehen.
    const [source, result] = (await copySelection(page, '.std-tape')).split('\n');
    expect([source, result?.trim()]).toEqual(['1/3 + 1/4', '= 7/12']);
});

test('trennt beim Kopieren, was am Bildschirm Abstand hat', async ({ page }) => {
    await openTab(page, 'TRIG');
    await page.locator('[data-trig-input]').fill('tan(30)');
    await page.locator('#execute').click();
    // Die Näherung steht unter dem Wert; das hängt an der Liste außerhalb der Markierung.
    const cosine = await copySelection(page, '.trig-circle dt.is-cos + dd');
    expect(cosine).toBe('√(3)/2\n≈ 0.86603');

    await plot(page, 'x³−3x+1/3');
    await clickTab(page, 'Diskussion');
    await expect(page.locator('.plot-discussion')).toBeVisible();
    const lines = (await copySelection(page, '.plot-discussion')).split('\n');
    expect(lines).toContain('f(0) = 1/3 ≈ 0.333333');
    expect(lines).toContain('H(−1 | 7/3) ≈ (−1 | 2.33333) lokales Maximum');
});

test.describe('Druck', () => {
    const INK = 120;
    /** Achsen des hellen Themes */
    const AXIS = [71, 85, 105] as const;
    const SCENES: Readonly<Record<string, (page: Page) => Promise<void>>> = {
        'STD Rechenweg': async (page) => {
            await page.locator('#display').fill('3 + 4×(2−5)^2 − (1/2+1/3)×6');
            await page.locator('#execute').click();
            await clickTab(page, 'Rechenweg');
        },
        'ANA Rechenweg': async (page) => {
            await page.locator('[data-calculus-expression]').fill('x²·sin(3x)');
            await page.locator('[data-calculus-operation="antiderivative"]').click();
            await clickTab(page, 'Rechenweg');
        },
        'ANA Graph': async (page) => {
            await page.locator('[data-calculus-expression]').fill('x³−3x');
            await page.locator('[data-calculus-operation="integral"]').click();
            await clickTab(page, 'Graph');
            await expect(page.locator('.calculus-canvas canvas')).toBeVisible();
        },
        'PLOT Graph': async (page) => {
            await page.locator('[data-plot-expr]').fill('x³−3x');
            await page.locator('#execute').click();
            await expect(page.locator('#plot-canvas')).toHaveAttribute('aria-busy', 'false');
        },
        'MAT Ergebnis': async (page) => {
            await page.locator('[data-matrix-expression]').fill('2A');
            await page.locator('#execute').click();
            await clickTab(page, 'A 2×2');
            await page.locator('#matrix-panel-A input').first().fill('7');
            await clickTab(page, 'Ergebnis');
            await expect(page.locator('.matrix-changes')).toBeVisible();
        },
    };
    /** Helligste Schriftfarbe; mit ihr zeichnet der Browser auch Bruchstriche und Wurzeln. */
    const brightest = (page: Page): Promise<number> =>
        page.locator('#content-wrapper').evaluate((wrapper) =>
            Math.max(
                0,
                ...[...wrapper.querySelectorAll('math, p, h2')]
                    .filter((element) => element.checkVisibility())
                    .map((element) => {
                        const channels = getComputedStyle(element).color.match(/\d+/g) ?? [];
                        return Math.min(...channels.slice(0, 3).map(Number));
                    }),
            ),
        );
    /** Bildpunkte der Achsen gleich nach dem Ereignis; der Browser druckt dann, ohne zu warten. */
    const countAxes = (page: Page, event: string): Promise<number> =>
        page.evaluate(
            ([type, axis]) => {
                window.dispatchEvent(new Event(type));
                const canvas = [...document.querySelectorAll('canvas')].find((each) =>
                    each.checkVisibility(),
                );
                const { width = 0, height = 0 } = canvas ?? {};
                const pixels = canvas?.getContext('2d')?.getImageData(0, 0, width, height).data;
                let count = 0;
                for (let i = 0; pixels !== undefined && i < pixels.length; i += 4) {
                    if (axis.every((channel, offset) => pixels[i + offset] === channel)) count += 1;
                }
                return count;
            },
            [event, AXIS] as const,
        );
    /** Bereiche der Anzeige, die einen Teil ihres Inhalts abschneiden */
    const clipped = (page: Page): Promise<string[]> =>
        page.locator('main').evaluate((main) =>
            [main, ...main.querySelectorAll<HTMLElement>('*')]
                .filter((element) => element.checkVisibility() && !element.matches('.sr-only'))
                .filter((element) => {
                    const { overflowX, overflowY } = getComputedStyle(element);
                    const { scrollWidth, scrollHeight, clientWidth, clientHeight } = element;
                    return (
                        (overflowY !== 'visible' && scrollHeight > clientHeight + 1) ||
                        (overflowX !== 'visible' && scrollWidth > clientWidth + 1)
                    );
                })
                .map((element) => `${element.tagName}.${element.getAttribute('class') ?? ''}`),
        );

    for (const [scene, prepare] of Object.entries(SCENES)) {
        test(`zeigt ${scene} in voller Länge, dunkel auf hell und ohne Tasten`, async ({
            page,
        }) => {
            const isGraph = scene.endsWith('Graph');
            await page.setViewportSize({ width: 703, height: 500 });
            await openTab(page, scene.slice(0, scene.indexOf(' ')));
            await prepare(page);
            const axes = await countAxes(page, 'beforeprint');
            if (isGraph) expect(axes).toBeGreaterThan(100);
            await page.emulateMedia({ media: 'print' });
            await expect(page.locator('.keypad')).toBeHidden();
            await expect(page.locator('#submenu')).toBeHidden();
            await expect(page.locator('main button:not([role="tab"]):visible')).toHaveCount(0);
            expect(await clipped(page)).toEqual([]);
            expect(await brightest(page)).toBeLessThan(INK);
            if (isGraph) {
                const box = await page.locator('canvas:visible').boundingBox();
                expect(box?.width).toBeGreaterThan(600);
                expect(box?.height).toBeGreaterThan(150);
            }

            await page.emulateMedia({ media: 'screen' });
            expect(await countAxes(page, 'afterprint')).toBe(0);
            await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        });
    }
});

/** Bedienung, die ein Feld auf einen anderen Wert setzt */
interface Replacement {
    readonly name: string;
    readonly mode: string;
    readonly selector: string;
    /** Bringt das Feld auf den Bildschirm und legt an, was `replace` braucht. */
    readonly prepare?: (page: Page) => Promise<void>;
    /** Entwurf, der dabei verloren geht */
    readonly draft?: string;
    readonly replace: (page: Page) => Promise<void>;
    readonly expected: RegExp | string;
}

const clickTab = (page: Page, name: string): Promise<void> =>
    page.locator('#content-wrapper').getByRole('tab', { name, exact: true }).click();

/** Rechnet etwas aus; danach steht es im Verlauf. */
const compute =
    (selector: string, source: string) =>
    async (page: Page): Promise<void> => {
        await page.locator(selector).fill(source);
        await page.locator('#execute').click();
    };
const chooseFromHistory = async (page: Page): Promise<void> => {
    const history = page.locator('details:visible', { hasText: 'Verlauf' });
    await history.locator('summary').click();
    await history.getByRole('button').first().click();
};

const REPLACEMENTS: readonly Replacement[] = [
    {
        name: 'der Griff am Einheitskreis',
        mode: 'TRIG',
        selector: '[data-trig-input]',
        replace: (page) => page.getByRole('slider').press('ArrowUp'),
        expected: '46',
    },
    {
        name: 'ein Dreieck als Beispiel',
        mode: 'TRIG',
        selector: '[data-trig-part="a"]',
        prepare: (page) => clickTab(page, 'Dreieck'),
        // Beispiele gibt es nur, solange alle Felder leer sind.
        draft: '',
        replace: (page) => page.locator('#trig-panel-triangle button').first().click(),
        expected: /^\d+$/,
    },
    {
        name: 'eine Operation',
        mode: 'MAT',
        selector: '[data-matrix-expression]',
        replace: (page) => page.locator('[data-matrix-operation="det"]').click(),
        expected: 'det(A)',
    },
    {
        name: 'der Verlauf',
        mode: 'MAT',
        selector: '[data-matrix-expression]',
        prepare: compute('[data-matrix-expression]', '2A'),
        replace: chooseFromHistory,
        expected: '2A',
    },
    {
        name: 'ein anderes Zahlensystem',
        mode: 'BIN',
        selector: '#display',
        replace: (page) => page.locator('[data-base-mode="HEX"]').click(),
        expected: '2D',
    },
    {
        name: 'ein umgeschaltetes Bit',
        mode: 'BIN',
        selector: '#display',
        replace: (page) => page.locator('[data-bit="1"]').click(),
        expected: '47',
    },
    {
        name: 'der Verlauf',
        mode: 'CONV',
        selector: '[data-conv-input]',
        prepare: compute('[data-conv-input]', '5 km'),
        replace: chooseFromHistory,
        expected: '5 km',
    },
    {
        name: 'eine Stelle im Graphen',
        mode: 'PLOT',
        selector: '[data-plot-inspect-x]',
        prepare: async (page) => {
            await compute('[data-plot-expr]', 'x^2')(page);
            await expect(page.locator('#plot-canvas')).toHaveAttribute('aria-busy', 'false');
        },
        replace: (page) => page.locator('#plot-canvas').click({ position: { x: 120, y: 40 } }),
        expected: /^[−-]\d+(\.\d+)?$/,
    },
    {
        name: 'der Ausschnitt des Bildes',
        mode: 'FRAC',
        selector: '[data-fractal-target-re]',
        prepare: (page) => clickTab(page, 'Daten'),
        replace: async (page) => {
            await clickTab(page, 'Bild');
            await clickTab(page, 'Daten');
        },
        expected: '−0.65',
    },
    {
        name: 'die Konstante eines Orts',
        mode: 'FRAC',
        selector: '[data-fractal-seed-re]',
        prepare: async (page) => {
            await page.locator('[data-fractal-kind]').selectOption('julia');
        },
        replace: async (page) => {
            await page.locator('[data-fractal-place]').selectOption('Douady-Kaninchen');
        },
        expected: /^−0\.12\d*$/,
    },
];

for (const { name, mode, selector, prepare, draft = '45', replace, expected } of REPLACEMENTS) {
    test(`holt in ${mode} mit Strg+Z nichts zurück, was ${name} ersetzt hat`, async ({
        page,
        isMobile,
    }) => {
        test.skip(isMobile, 'Auf Telefonen bekommt das Feld keinen Fokus');
        await openTab(page, mode);
        await prepare?.(page);
        await typeAndDelete(page, selector);
        await page.keyboard.type(draft);
        await replace(page);
        const field = page.locator(selector);
        await expect(field).toHaveValue(expected);
        const value = await field.inputValue();
        expect(await rewind(page, selector)).toEqual([value]);
        // Danach lässt sich normal weiterschreiben. Der Verlauf gilt für die ganze Seite; war das Feld
        // leer, hat Strg+Z ein anderes geändert und dorthin gewechselt.
        await field.press('End');
        await page.keyboard.type('+');
        await expect(field).toHaveValue(`${value}+`);
    });
}

/** Felder mit neuem Text; die Schreibmarke steht am Ende im letzten, einem Nebenfeld. */
const EDITS: Readonly<Record<string, readonly (readonly [selector: string, text: string])[]>> = {
    ANA: [
        ['[data-calculus-expression]', 'x^2'],
        ['[data-calculus-position]', '12'],
        ['[data-calculus-to]', '3'],
    ],
    PLOT: [
        ['[data-plot-expr]', 'x^2'],
        ['[data-plot-min]', '-5'],
        ['[data-plot-max]', '5'],
    ],
    TRIG: [
        ['[data-trig-part="a"]', '3'],
        ['[data-trig-part="b"]', '14'],
        ['[data-trig-part="c"]', '15'],
    ],
    CONV: [
        ['[data-conv-input]', '51'],
        ['[data-conv-custom-from]', 'kg'],
        ['[data-conv-custom-to]', 'g'],
    ],
    FRAC: [
        ['[data-fractal-target-re]', '0.25'],
        ['[data-fractal-target-im]', '1'],
        ['[data-fractal-target-zoom]', '20'],
    ],
};

for (const [mode, edits] of Object.entries(EDITS)) {
    test(`holt in ${mode} mit Strg+Z zurück, was AC geleert hat`, async ({ page, isMobile }) => {
        test.skip(isMobile, 'Auf Telefonen bekommt das Feld keinen Fokus');
        await openTab(page, mode);
        if (mode === 'TRIG') await page.getByRole('tab', { name: 'Dreieck' }).click();
        if (mode === 'FRAC') await page.getByRole('tab', { name: 'Daten' }).click();
        if (mode === 'CONV') await page.locator('[data-conv-cat]').selectOption('custom');

        const fields = edits.map(([selector]) => page.locator(selector));
        const read = () => Promise.all(fields.map((field) => field.inputValue()));
        /** Je Feld alle Texte, die es wirklich gab */
        const known = (await read()).map((value) => new Set([value]));
        const note = async (): Promise<string[]> => {
            const values = await read();
            values.forEach((value, index) => known[index]?.add(value));
            return values;
        };
        for (const [selector, text] of edits) {
            await page.locator(selector).click();
            await page.keyboard.press('ControlOrMeta+a');
            for (const character of text) {
                await page.keyboard.type(character);
                await note();
            }
        }
        const typed = await read();
        await page.locator('#clear').click();
        const cleared = await note();
        expect(cleared).not.toEqual(typed);

        const seen: string[][] = [];
        const repeat = async (shortcut: string): Promise<void> => {
            for (let step = 0; step < 12; step += 1) {
                await page.keyboard.press(shortcut);
                seen.push(await read());
            }
        };
        await repeat('ControlOrMeta+z');
        expect(seen).toContainEqual(typed);
        await repeat('ControlOrMeta+Shift+z');
        expect(seen.at(-1)).toEqual(cleared);
        const foreign = seen.flatMap((values) =>
            values.filter((value, index) => known[index]?.has(value) !== true),
        );
        expect(foreign).toEqual([]);
    });
}

test('legt die Lizenztexte der gebündelten Bibliotheken bei', async ({ page, request }) => {
    const address = await page
        .locator('link[rel="license"]')
        .evaluate((link: HTMLLinkElement) => link.href);
    const licenses = await (await request.get(address)).text();
    for (const name of ['chart.js', 'chartjs-plugin-zoom', '@kurkle/color']) {
        expect(licenses).toContain(`## ${name} - `);
    }
    expect(licenses.match(/The above copyright notice and this permission notice/g)).toHaveLength(
        3,
    );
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
    await expect(values).toContainText('f3(−3.27)≈');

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
    await expect(page.locator('[data-plot-inspect-out]')).toHaveText('f1(0)=−3 · f2(0)=0');
});

test('speichert Werte als CSV und den Graphen als Bild', async ({ page }) => {
    await plot(page, 'x²');
    const image = page.waitForEvent('download');
    await page.getByRole('button', { name: 'PNG' }).click();
    expect((await image).suggestedFilename()).toBe('graph.png');

    await page.getByRole('tab', { name: 'Werte' }).click();
    await expect(page.getByRole('row', { name: '−10 100', exact: true })).toBeVisible();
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
    await expect(page.locator('[data-plot-inspect-out]')).toContainText('f(0) nicht definiert');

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

test('unterscheidet zu große Werte von Definitionslücken', async ({ page }) => {
    await plot(page, 'e^(x²)');
    await page.getByRole('textbox', { name: 'Stelle x' }).fill('30');
    await expect(page.locator('[data-plot-inspect-out]')).toHaveText('f(30) zu groß');
    await page.getByRole('textbox', { name: 'Intervall von' }).fill('30');
    await page.getByRole('textbox', { name: 'Intervall bis' }).fill('40');
    await page.locator('#execute').click();
    await expect(page.locator('[data-plot-status]')).toHaveText(
        'e^(x²) ist im ganzen Intervall zu groß für die Zeichnung.',
    );
    await page.getByRole('tab', { name: 'Diskussion' }).click();
    await expect(page.getByRole('tabpanel', { name: 'Diskussion' })).toContainText(
        'Werte im Intervall',
    );
    await page.getByRole('tab', { name: 'Werte' }).click();
    await expect(page.getByRole('row', { name: '30 zu groß', exact: true })).toBeVisible();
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
    // 56 Moduswechsel passen auf ausgelasteten Rechnern nicht in die übliche Zeit.
    test.slow();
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
    // Auch hier wechselt der Test bis zu 56-mal den Modus.
    test.slow();
    const sizes = isMobile
        ? [
              [320, 568],
              [375, 667],
              [412, 839],
          ]
        : [
              [521, 480],
              [521, 600],
              [560, 400],
              [640, 480],
              [640, 360],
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

test.describe('Ohne JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('sagt die Seite, dass sie es braucht', async ({ page }) => {
        await expect(page.locator('noscript p')).toBeVisible();
        await expect(page.locator('noscript p')).toContainText('JavaScript');
        await expect(page.locator('.boot-failure')).toHaveCSS('display', 'none');
    });
});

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

    test('weicht dem ersten getippten Zeichen, ohne eines zu verlieren', async ({ page }) => {
        await expect(page.locator('#view0')).toBeVisible();
        await page.keyboard.type('12+3');
        await expect(page.locator('#view0')).toBeHidden();
        await expect(page.locator('#display')).toHaveValue('12+3');
    });

    test('passt auch auf die kleinsten Telefone', async ({ page }) => {
        for (const [width, height] of [
            [320, 480],
            [320, 520],
            [375, 480],
            [480, 320],
            [320, 568],
        ] as const) {
            await page.setViewportSize({ width, height });
            await page.reload();
            const hidden = await page
                .locator('#view0')
                .evaluate(({ scrollHeight, clientHeight }) => scrollHeight - clientHeight);
            expect(hidden, `${width} × ${height}`).toBeLessThanOrEqual(0);
        }
    });

    test('nennt einen Ladefehler und behält dabei das gewählte Theme', async ({ page }) => {
        await page.locator('#theme-toggle').click();
        await page.route(/\/assets\/index-[^/]*\.js$/, (route) => route.abort());
        page.removeAllListeners('console');
        await page.reload();
        // Das Theme trägt schon das Skript im Kopf der Seite ein, das die CSP erlauben muss.
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
        const failure = page.locator('.boot-failure');
        await expect(failure).toBeHidden();
        // Die Wartezeit steht im Stylesheet.
        await failure.evaluate((element) => {
            for (const animation of element.getAnimations()) animation.finish();
        });
        await expect(failure).toBeVisible();
        await expect(failure).toContainText('Verbindung prüfen');
    });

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
