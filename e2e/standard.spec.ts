import { expect, type Locator } from '@playwright/test';
import { expectAccessible, test, useFonts } from './test.ts';

const calculate = async (page: Parameters<typeof expectAccessible>[0], source: string) => {
    await page.locator('#display').fill(source);
    await page.locator('#execute').click();
};

test('setzt exakte Ergebnisse als Formel', async ({ page }) => {
    await calculate(page, '√8 + √2');
    await expect(page.locator('.std-result msqrt')).toBeVisible();
    await expect(page.locator('.std-result small')).toContainText('4.24264068712');
});

test('rechnet nach = mit dem Tastenfeld beim letzten Ergebnis weiter', async ({ page }) => {
    const press = async (...keys: string[]) => {
        for (const key of keys) {
            const selector = key === '=' ? '#execute' : `.btn[data-value="${key}"]`;
            await page.locator(selector).click();
        }
    };
    await press('1', '÷', '3', '=', '×', '3', '=');
    await expect(page.locator('#display')).toHaveValue('1');
    await press('−', '4', '=');
    await expect(page.locator('#display')).toHaveValue('-3');
});

test('löst Gleichungen und zeigt den Rechenweg', async ({ page }) => {
    await calculate(page, 'x² = 5x − 6');
    await expect(page.getByRole('log')).toContainText(/=\s*3/);
    await calculate(page, '2+3×4');
    await page.getByRole('tab', { name: 'Rechenweg' }).click();
    await expect(page.locator('#std-panel-steps li')).toHaveCount(2);
});

for (const tab of ['Details', 'Rechenweg']) {
    test(`${tab} ist barrierefrei`, async ({ page }) => {
        await calculate(page, '(1/3+√2)×2');
        await page.getByRole('tab', { name: tab }).click();
        await expectAccessible(page);
    });
}

test('zeigt den ganzen Startbildschirm auch auf kleinen Telefonen', async ({ browser }) => {
    const page = await browser.newPage({
        viewport: { width: 320, height: 568 },
        reducedMotion: 'no-preference',
    });
    await useFonts(page);
    await page.goto('/');
    const isComplete = await page.locator('#view0').evaluate((screen) => {
        const last = screen.querySelector('.boot-progress')?.getBoundingClientRect();
        return last !== undefined && last.bottom <= screen.getBoundingClientRect().bottom;
    });
    expect(isComplete).toBe(true);
    // Die Anfangsbuchstaben der Module ergeben den Namen des Autors.
    const initials = await page.locator('.boot-modules b').allTextContents();
    expect(initials.join('')).toBe('MATTHIASW');
    await page.close();
});

const boxOf = (locator: Locator): Promise<DOMRect> =>
    locator.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect);
/** Höhe des Formelsatzes selbst; seine Zeile darum herum kann höher oder niedriger sein. */
const inkOf = (formula: Locator): Promise<{ readonly top: number; readonly bottom: number }> =>
    formula.locator('math').evaluateAll((parts) => {
        const boxes = parts.map((part) => part.getBoundingClientRect());
        return {
            top: Math.min(...boxes.map(({ top }) => top)),
            bottom: Math.max(...boxes.map(({ bottom }) => bottom)),
        };
    });

test('gibt wieder geöffneten Zeilen ihr Winkelmaß, bis sie das Feld verlassen', async ({
    page,
}) => {
    const unit = page.locator('[data-std-unit]');
    const display = page.locator('#display');
    await calculate(page, 'sin(30)');
    await page.locator('[data-std-angle]').click();
    await page.locator('.std-expression').click();
    await expect(unit).toHaveText('DEG');
    await expect(page.locator('.std-preview-result')).toHaveText(/=\s*0\.5/);
    await display.focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('sin(1)');
    await expect(unit).toHaveText('RAD');
    await page.keyboard.press('Enter');
    await expect(display).toHaveValue('0.841470984808');
    for (const expected of ['RAD', 'DEG']) {
        await page.keyboard.press('ArrowUp');
        await expect(unit).toHaveText(expected);
    }
    await page.locator('#clear').click();
    await expect(unit).toHaveText('RAD');
});

test('nennt in jeder Schaltfläche des Verlaufs Rechnung und Ergebnis', async ({ page }) => {
    await calculate(page, '√8 + √2');
    await calculate(page, 'sin(30)');
    await calculate(page, 'x² = 5x − 6');
    // Aus Formelsatz bildet der Browser keinen Namen.
    for (const name of [
        '√(8) + √(2), erneut bearbeiten',
        '= 3·√(2) ≈ 4.24264068712, einsetzen',
        'sin(30) (DEG), erneut bearbeiten',
        '= 0.5, einsetzen',
        'x^2 = 5·x − 6, erneut bearbeiten',
        'x_1 = 2, x_2 = 3, einsetzen',
    ]) {
        await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await expectAccessible(page);
});

test('öffnet auf Telefonen auch nach = nicht die Bildschirmtastatur', async ({
    page,
    isMobile,
}) => {
    test.skip(!isMobile, 'Am Desktop hat das Feld den Fokus');
    const display = page.locator('#display');
    await page.locator('.std-shell .report-examples button').first().tap();
    await expect(page.locator('.std-result')).toHaveCount(1);
    await expect(display).not.toBeFocused();
    for (const key of ['1', '+', '2']) await page.locator(`.btn[data-value="${key}"]`).tap();
    await page.locator('#execute').tap();
    await expect(display).toHaveValue('3');
    await expect(display).not.toBeFocused();
    // Das Ergebnis ist trotzdem markiert, die nächste Ziffer ersetzt es.
    await page.locator('.btn[data-value="7"]').tap();
    await expect(display).toHaveValue('7');
});

for (const [operator, digit, expected] of [
    ['^', '2', '9'],
    ['-', '5', '-2'],
    ['×', '5', '15'],
] as const) {
    test(`setzt mit ${operator} von einer Tottaste das Ergebnis fort`, async ({
        page,
        isMobile,
    }) => {
        test.skip(isMobile, 'Tottasten gibt es auf Tastaturen');
        await calculate(page, '1+2');
        const display = page.locator('#display');
        await expect(display).toBeFocused();
        const session = await page.context().newCDPSession(page);
        await session.send('Input.imeSetComposition', {
            text: operator,
            selectionStart: 1,
            selectionEnd: 1,
        });
        await session.send('Input.insertText', { text: operator });
        await expect(display).toHaveValue(`Ans${operator}`);
        await page.keyboard.type(digit);
        await page.keyboard.press('Enter');
        await expect(display).toHaveValue(expected);
    });
}

for (const [width, height, fontSize] of [
    [390, 844, 16],
    [360, 640, 16],
    [320, 568, 16],
    [1366, 768, 16],
    [390, 844, 24],
] as const) {
    test(`trennt Vorschau, Ergebnis und Eingabe bei ${width} × ${height} und ${fontSize} px`, async ({
        page,
    }) => {
        await page.setViewportSize({ width, height });
        await page.locator(':root').evaluate((root, size) => {
            root.style.fontSize = `${size}px`;
        }, fontSize);
        for (const source of ['1/3', '2+3']) await calculate(page, source);
        const field = page.locator('#display');
        const preview = page.locator('.std-preview');
        const result = preview.locator('.std-preview-result');
        for (const source of [
            '1+2',
            '12345678+23456789×3456789',
            '1234567.89×98765.4321',
            'sin(30)+cos(60)+tan(45)+√(2)+√(3)',
            '(1/3+1/7)/(1/5+√2)+123456789×987654321',
            '((1/2)/(3/4))/((5/6)/(√7/8))+1',
            '1/(1+1/(1+1/(1+1/(1+1/(1+1/2)))))',
        ]) {
            await field.fill(source);
            const box = await boxOf(preview);
            const { right } = await boxOf(result);
            const digits = await inkOf(result);
            expect(box.bottom, source).toBeLessThanOrEqual((await boxOf(field)).top);
            // Ein angeschnittenes Ergebnis sähe aus wie eine andere Zahl.
            const hidden = await result.evaluate((part) => part.scrollWidth - part.clientWidth);
            expect(hidden, source).toBeLessThanOrEqual(0);
            expect(right, source).toBeLessThanOrEqual(box.right);
            expect(digits.top, source).toBeGreaterThanOrEqual(box.top);
            expect(digits.bottom, source).toBeLessThanOrEqual(box.bottom);
            // Auch das letzte Ergebnis im Verlauf bleibt zu sehen.
            await expect(page.locator('.std-result').last()).toBeInViewport({ ratio: 0.8 });

            // Wo die Höhe fehlt, rollt die Formel hinter dem Ergebnis hervor.
            await preview.evaluate((element) => {
                element.scrollTop = element.scrollHeight;
            });
            const input = preview.locator('.formula').first();
            const formula = await boxOf(input);
            const { left, top } = await boxOf(result);
            expect(formula.right <= left || formula.bottom <= top, source).toBe(true);
            const ink = await inkOf(input);
            expect(ink.bottom, source).toBeLessThanOrEqual(formula.bottom + 0.5);
            expect(ink.bottom, source).toBeLessThanOrEqual(box.bottom);
        }
    });
}

test('schneidet auf kleinen Telefonen keine Vorschau unerreichbar ab', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const preview = page.locator('.std-preview');
    await calculate(page, '1/0');
    await expect(page.getByRole('alert')).toHaveText('Division durch null');
    // Vom Bruch wäre neben der Meldung nur der Zähler zu sehen.
    await expect(preview).toBeHidden();
    // So viele Brüche ineinander sind in jeder Schrift zu hoch.
    await page.locator('#display').fill(`${'1/(1+'.repeat(8)}1/2${')'.repeat(8)}`);
    await expect(preview).toHaveRole('group');
    await expectAccessible(page);
    await page.locator('#display').fill('1234567890'.repeat(6));
    await expect(page.getByRole('group', { name: 'Vorschau der Eingabe' })).toBeVisible();
    await expectAccessible(page);
    await page.locator('#display').fill('1/3');
    await expect(preview).not.toHaveAttribute('tabindex');
});

test('blättert mit ↑ erst aus der obersten Zeile der Eingabe', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await calculate(page, '1+1');
    const display = page.locator('#display');
    const draft = Array.from({ length: 9 }, (_, index) => `${index + 1}`.repeat(8)).join('+');
    await display.fill(draft);
    await display.press('ArrowUp');
    await expect(display).toHaveValue(draft);
    const place = await display.evaluate((field: HTMLTextAreaElement) => field.selectionStart);
    expect(place).toBeLessThan(draft.length);
    for (let step = 0; step < 5; step += 1) await display.press('ArrowUp');
    await expect(display).toHaveValue('1+1');
    await display.press('ArrowDown');
    await expect(display).toHaveValue(draft);
});

test('umschließt in den Details auch Zahlen, die breiter sind als das Gerät', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await calculate(page, '12345678901234567890×98765432109876543210');
    await page.getByRole('tab', { name: 'Details' }).click();
    const summary = page.locator('#std-panel-details .std-summary');
    const formula = await boxOf(summary.locator('.formula'));
    expect(formula.width).toBeGreaterThan(320);
    expect((await boxOf(summary)).right).toBeGreaterThanOrEqual(formula.right);
});

test('lässt ≈ in den Details nicht allein in einer Zeile stehen', async ({ page }) => {
    for (const size of [
        { width: 1280, height: 960 },
        { width: 390, height: 844 },
    ]) {
        await page.setViewportSize(size);
        await calculate(page, '355÷113');
        await page.getByRole('tab', { name: 'Details' }).click();
        const digits = page
            .locator('#std-panel-details dt', { hasText: '40 Ziffern' })
            .locator('+ dd');
        const tops = await digits.evaluate((entry) => {
            const walker = document.createTreeWalker(entry, NodeFilter.SHOW_TEXT);
            const found: number[] = [];
            while (walker.nextNode() !== null) {
                const { currentNode: node } = walker;
                for (const [index, character] of Array.from(node.textContent ?? '').entries()) {
                    if (!/[≈\d]/.test(character)) continue;
                    const range = document.createRange();
                    range.setStart(node, index);
                    range.setEnd(node, index + 1);
                    found.push(range.getBoundingClientRect().top);
                }
            }
            return found.slice(0, 2);
        });
        expect(tops).toHaveLength(2);
        expect(Math.abs((tops[1] ?? 0) - (tops[0] ?? 0))).toBeLessThan(5);
    }
});

test('schneidet den Fokusring in rollenden Reihen nicht ab', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await calculate(page, 'r = 13×3');
    for (const selector of ['[data-std-value="ANS"]', '[data-std-insert="sin("]']) {
        const space = await page.locator(selector).evaluate((control) => {
            const row = control.closest('.std-store, .submenu-keys');
            const [inner, outer] = [control, row ?? control].map((element) =>
                element.getBoundingClientRect(),
            );
            if (inner === undefined || outer === undefined) return 0;
            return Math.min(inner.top - outer.top, outer.bottom - inner.bottom);
        });
        // Zwei Pixel Ring und zwei Pixel Abstand
        expect(space, selector).toBeGreaterThanOrEqual(4);
    }
});

test('behält die letzte Zeile des Verlaufs im Blick, wenn die Vorschau erscheint', async ({
    page,
}) => {
    for (const source of ['1/3', '2+3', 'x² = 9', 'sin(30)']) await calculate(page, source);
    await page.locator('#display').fill('12345678+23456789×3456789');
    await expect(page.locator('.std-preview')).toBeVisible();
    await expect(page.locator('.std-result').last()).toBeInViewport({ ratio: 0.99 });
});
