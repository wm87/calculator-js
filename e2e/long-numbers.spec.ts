import { expect, type Page } from '@playwright/test';
import { enlargeText, openTab, test } from './test.ts';

const LONG = '123456789012345678901234567890';

/**
 * Zahlen, von denen Ziffern weder zu sehen noch durch Rollen zu erreichen sind. Was der Browser gar
 * nicht zeichnet, hat keine Fläche; was ein Bereich abschneidet, liegt außerhalb seiner Rollfläche.
 */
const lostDigits = (page: Page): Promise<string[]> =>
    page.locator('#content-wrapper').evaluate((display) => {
        const range = document.createRange();
        const areasOf = (element: Element | null): Element[] => {
            if (element === null || element === document.body) return [];
            const isClipping = getComputedStyle(element).overflowX !== 'visible';
            return [...(isClipping ? [element] : []), ...areasOf(element.parentElement)];
        };
        const isInside = ({ left, right }: DOMRect, area: Element | undefined): boolean => {
            if (area === undefined) return right <= window.innerWidth;
            const start = area.getBoundingClientRect().left + area.clientLeft - area.scrollLeft;
            const canScroll = ['auto', 'scroll'].includes(getComputedStyle(area).overflowX);
            const width = canScroll ? area.scrollWidth : area.clientWidth;
            return left >= start - 1 && right <= start + width + 1;
        };
        const numbers = document.createTreeWalker(display, NodeFilter.SHOW_TEXT);
        const lost: string[] = [];
        while (numbers.nextNode() !== null) {
            const { currentNode: node } = numbers;
            const text = node.textContent ?? '';
            const parent = node.parentElement;
            if (!/\d/.test(text) || !parent?.checkVisibility()) continue;
            if (parent.closest('.sr-only, svg, option') !== null) continue;
            const [area] = areasOf(parent);
            const missing = Array.from(text.matchAll(/\d/g), ({ index }) => {
                range.setStart(node, index);
                range.setEnd(node, index + 1);
                const [box] = range.getClientRects();
                return box !== undefined && box.width > 0 && isInside(box, area);
            }).filter((isFound) => !isFound).length;
            if (missing > 0) lost.push(`${text}: ${missing} Ziffern fehlen`);
        }
        return lost;
    });

const calculate = async (page: Page, source: string): Promise<void> => {
    await page.locator('#display').fill(source);
    await page.locator('#execute').click();
};
const integrate = async (page: Page): Promise<void> => {
    await openTab(page, 'ANA');
    await page.locator('[data-calculus-expression]').fill('x^50·e^x');
    await page.getByRole('button', { name: 'Stammfunktion:' }).click();
    await expect(page.locator('.calculus-result')).toBeVisible();
};

/** Je Ansicht eine Rechnung mit langen Zahlen; danach steht sie auf der Anzeige. */
const SCENES: Readonly<Record<string, (page: Page) => Promise<void>>> = {
    'STD, Verlauf': async (page) => {
        for (const source of ['2^64', '25!', `${LONG}/7`]) await calculate(page, source);
    },
    'STD, Details': async (page) => {
        await calculate(page, '355/113');
        await openTab(page, 'Details');
    },
    'STD, Rechenweg': async (page) => {
        await calculate(page, `${LONG}·3 + 25!`);
        await openTab(page, 'Rechenweg');
    },
    'ANA, Ergebnis': integrate,
    'ANA, Rechenweg': async (page) => {
        await integrate(page);
        await openTab(page, 'Rechenweg');
    },
    'PLOT, Diskussion': async (page) => {
        await openTab(page, 'PLOT');
        await page.locator('[data-plot-expr]').fill(`${LONG}·x³ − 3x`);
        await page.locator('#execute').click();
        await openTab(page, 'Diskussion');
        await expect(page.locator('.plot-discussion')).toBeVisible();
    },
    'TRIG, Werte': async (page) => {
        await openTab(page, 'TRIG');
        await page.locator('[data-trig-input]').fill(LONG);
        await page.locator('#execute').click();
        await openTab(page, 'Werte');
    },
    'TRIG, Dreieck': async (page) => {
        await openTab(page, 'TRIG');
        await openTab(page, 'Dreieck');
        for (const [part, digit] of Object.entries({ a: 3, b: 4, c: 5 })) {
            await page.locator(`[data-trig-part="${part}"]`).fill(`${digit}${'0'.repeat(26)}`);
        }
        await expect(page.locator('.triangle-parts')).toBeVisible();
    },
    'CONV, Ergebnis': async (page) => {
        await openTab(page, 'CONV');
        await page.locator('[data-conv-input]').fill(`${LONG} km → mm`);
        await page.locator('#execute').click();
    },
    'CONV, Tabelle': async (page) => {
        await openTab(page, 'CONV');
        await page.locator('[data-conv-digits]').selectOption('40');
        await page.locator('[data-conv-input]').fill(`${LONG} km → mi`);
        await openTab(page, 'Tabelle');
    },
    'MAT, Determinante': async (page) => {
        await openTab(page, 'MAT');
        await page.locator('.matrix-grid input:visible').first().fill(LONG);
        await page.locator('.matrix-grid input:visible').last().fill(LONG);
        await page.locator('[data-matrix-operation="det"]').click();
    },
};

test.describe('Lange Zahlen', () => {
    test.beforeEach(({ isMobile }) => {
        test.skip(isMobile, 'Die Fenstergröße bestimmt der Test selbst');
        test.slow();
    });

    for (const [width, height, percent] of [
        [320, 568, 100],
        [521, 600, 100],
        [390, 844, 200],
        [1280, 960, 100],
        [1280, 960, 200],
    ] as const) {
        test(`sind mit jeder Ziffer erreichbar: ${width} × ${height}, ${percent} %`, async ({
            page,
        }) => {
            await page.setViewportSize({ width, height });
            for (const [scene, prepare] of Object.entries(SCENES)) {
                await page.goto('/');
                await enlargeText(page, percent);
                await prepare(page);
                await expect.poll(() => lostDigits(page), scene).toEqual([]);
                const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
                expect(pageWidth, scene).toBe(width);
            }
        });
    }

    test('rollen im Verlauf auch mit der Tastatur bis zur letzten Ziffer', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await calculate(page, '25!');
        const tape = page.getByRole('tabpanel', { name: 'Verlauf' });
        const number = tape.locator('.std-result mn');
        await expect(number).toHaveText('15511210043330985984000000');
        /** Ob die letzte Ziffer gezeichnet ist und im sichtbaren Ausschnitt liegt */
        const showsEnd = () =>
            number.evaluate((element) => {
                const range = document.createRange();
                const text = element.firstChild;
                const area = element.closest('[role="tabpanel"]');
                if (text === null || area === null) return false;
                range.setStart(text, (text.textContent ?? '').length - 1);
                range.setEndAfter(text);
                const [box] = range.getClientRects();
                const edge = area.getBoundingClientRect().left + area.clientLeft + area.clientWidth;
                return box !== undefined && box.width > 0 && box.right <= edge + 1;
            });
        expect(await showsEnd()).toBe(false);
        await tape.focus();
        for (let step = 0; step < 5; step += 1) await page.keyboard.press('ArrowRight');
        await expect.poll(showsEnd).toBe(true);
    });

    test('lassen zwischen den Zeilen einer Formel keine leer', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await SCENES['ANA, Rechenweg']?.(page);
        const gaps = await page.locator('.report-steps .formula').evaluateAll((formulas) =>
            formulas.flatMap((formula) => {
                const boxes = Array.from(formula.querySelectorAll('math'), (section) =>
                    section.getBoundingClientRect(),
                );
                const line = parseFloat(getComputedStyle(formula).lineHeight);
                return boxes.map(
                    ({ top }, index) => (top - (boxes[index - 1]?.bottom ?? top)) / line,
                );
            }),
        );
        expect(gaps.length).toBeGreaterThan(100);
        expect(Math.max(...gaps)).toBeLessThan(1);
    });

    test('stehen im Dreieck nicht über den Winkeln', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 960 });
        await SCENES['TRIG, Dreieck']?.(page);
        const [sides, angles] = await page
            .locator('.triangle-parts .report-facts')
            .evaluateAll((lists) =>
                lists.map((list) => {
                    const { top, bottom } = list.getBoundingClientRect();
                    const ends = [...list.querySelectorAll('mn')].map(
                        (number) => number.getBoundingClientRect().right,
                    );
                    return {
                        top,
                        bottom,
                        left: list.getBoundingClientRect().left,
                        right: Math.max(...ends),
                    };
                }),
            );
        const isBeside = (sides?.right ?? Infinity) <= (angles?.left ?? 0);
        const isBelow = (sides?.bottom ?? Infinity) <= (angles?.top ?? 0);
        expect(isBeside || isBelow).toBe(true);
    });
});
