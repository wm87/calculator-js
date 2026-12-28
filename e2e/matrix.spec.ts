import { expect, type Page } from '@playwright/test';
import { expectAccessible, openTab, test } from './test.ts';

const cell = (page: Page, name: string, row: number, column: number) =>
    page.getByLabel(`${name}, Zeile ${row}, Spalte ${column}`, { exact: true });
const expression = (page: Page) => page.getByLabel('Matrix-Ausdruck');
const result = (page: Page) => page.getByRole('tabpanel', { name: 'Ergebnis' });
const rows = async (page: Page) => {
    const texts = await result(page).locator('.matrix-value').first().locator('tr').all();
    return Promise.all(
        texts.map(async (row) => (await row.locator('td').allTextContents()).join(' ')),
    );
};

test.beforeEach(async ({ page }) => {
    await openTab(page, 'MAT');
    await expect(cell(page, 'A', 1, 1)).toBeVisible();
});

test('füllt eine Matrix nur über das Tastenfeld und invertiert sie', async ({ page }) => {
    for (const value of ['1', '2', '3', '4']) {
        await page.locator(`.btn[data-value="${value}"]`).click();
        await page.locator('#execute').click();
    }
    await page.getByRole('button', { name: /^Inverse/ }).click();
    expect(await rows(page)).toEqual(['−2 1', '3/2 −1/2']);
    await expect(result(page).locator('.matrix-value').first()).toBeInViewport({ ratio: 1 });
});

test('überschreibt Zellen beim Antippen und wandert mit der Tastatur', async ({ page }) => {
    await cell(page, 'A', 1, 1).click();
    await page.keyboard.type('5');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.type('6');
    await page.keyboard.press('Enter');
    await page.keyboard.type('7');
    await page.keyboard.press('Tab');
    await page.keyboard.type('8');
    for (const [row, column, value] of [
        [1, 1, '5'],
        [1, 2, '6'],
        [2, 1, '7'],
        [2, 2, '8'],
    ] as const) {
        await expect(cell(page, 'A', row, column)).toHaveValue(value);
    }
});

test('behält beim Ändern der Größe den Fokus in der Auswahlliste', async ({ page }) => {
    const columns = page.getByLabel('Spalten von A');
    await columns.focus();
    await columns.selectOption('3');
    await expect(columns).toBeFocused();
    await cell(page, 'A', 1, 1).click();
    await page.keyboard.type('7');
    await expect(cell(page, 'A', 1, 1)).toHaveValue('7');
});

test('wertet einen Ausdruck aus und behält ihn zur Korrektur', async ({ page }) => {
    await expression(page).fill('2A·B⁻¹ − 3E');
    await expression(page).press('Enter');
    expect(await rows(page)).toEqual(['−1 0', '0 −1']);
    await expression(page).fill('A + ');
    await expression(page).press('Enter');
    await expect(page.getByRole('alert')).toHaveText('Ausdruck unvollständig');
    await expect(expression(page)).toHaveValue('A + ');
});

test('tauscht Tabellen über die Zwischenablage aus', async ({ page }) => {
    // Nachgebildet, damit der Test die Zwischenablage des Systems nicht überschreibt.
    await page.evaluate(() => {
        navigator.clipboard.writeText = (content) => {
            document.body.dataset['copied'] = content;
            return Promise.resolve();
        };
    });
    await cell(page, 'A', 1, 1).click();
    await cell(page, 'A', 1, 1).evaluate((input) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', '1\t2\t3\r\n0\t1\t4\r\n5\t6\t0');
        input.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
        );
    });
    await expect(page.getByRole('tab', { name: 'A 3×3' })).toBeVisible();

    await page.getByRole('button', { name: /^Inverse/ }).click();
    expect(await rows(page)).toEqual(['−24 18 5', '20 −15 −4', '−5 4 1']);
    await page.getByRole('button', { name: 'Tabelle' }).click();
    await expect(page.locator('.copy-feedback')).toHaveText('Kopiert');
    await expect(page.locator('body')).toHaveAttribute(
        'data-copied',
        '-24\t18\t5\n20\t-15\t-4\n-5\t4\t1\n\n1',
    );
});

test('gibt eine markierte Ergebnismatrix so weiter, dass andere damit rechnen', async ({
    page,
}) => {
    for (const [row, column, value] of [
        [1, 1, '1'],
        [1, 2, '2'],
        [2, 1, '3'],
        [2, 2, '4'],
    ] as const) {
        await cell(page, 'A', row, column).fill(value);
    }
    await page.getByRole('button', { name: /^Inverse/ }).click();
    expect(await rows(page)).toEqual(['−2 1', '3/2 −1/2']);
    const table = result(page).locator('.matrix-value').first();
    const { text, html } = await table.evaluate((element) => {
        document.getSelection()?.selectAllChildren(element);
        const clipboardData = new DataTransfer();
        element.dispatchEvent(
            new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }),
        );
        return {
            text: clipboardData.getData('text/plain'),
            html: clipboardData.getData('text/html'),
        };
    });
    expect(text.trim()).toBe('-2\t1\n3/2\t-1/2');

    await page.getByRole('tab', { name: /^B / }).click();
    await cell(page, 'B', 1, 1).evaluate((input, content) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/html', content);
        input.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
        );
    }, html);
    await expect(cell(page, 'B', 1, 1)).toHaveValue('-2');
    await expect(cell(page, 'B', 2, 2)).toHaveValue('-1/2');
});

test('fügt eine Spalte mit Dezimalkommas aus einer Tabellenkalkulation ein', async ({ page }) => {
    await cell(page, 'A', 1, 1).click();
    await cell(page, 'A', 1, 1).evaluate((input) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', '1,5\r\n\r\n3,5\r\n');
        clipboardData.setData('text/html', '<table><tr><td>1,5</td></tr></table>');
        input.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
        );
    });
    await expect(page.getByRole('tab', { name: 'A 3×2' })).toBeVisible();
    await expect(cell(page, 'A', 1, 1)).toHaveValue('1,5');
    await expect(cell(page, 'A', 1, 2)).toHaveValue('0');
    await expect(cell(page, 'A', 2, 1)).toHaveValue('');
    await expect(cell(page, 'A', 3, 1)).toHaveValue('3,5');
});

test('schreibt nach AC in den Ausdruck und nicht in die Matrix', async ({ page }) => {
    await expression(page).fill('2A');
    await page.locator('#execute').click();
    await page.locator('#clear').click();
    await page.locator('.btn[data-value="7"]').click();
    await expect(expression(page)).toHaveValue('7');
    await expect(cell(page, 'A', 1, 1)).toHaveValue('1');
});

test('nimmt mit Strg+Z auch zurück, was eine ganze Matrix überschreibt', async ({
    page,
    isMobile,
}) => {
    test.skip(isMobile, 'Auf Telefonen gibt es dafür die Taste');
    const cells = page.locator('#matrix-panel-A .matrix-grid input');
    const read = () =>
        cells.evaluateAll((inputs: HTMLInputElement[]) => inputs.map((i) => i.value));
    await cell(page, 'A', 1, 1).click();
    for (const value of ['7', '3', '5', '11']) {
        await page.keyboard.type(value);
        await page.keyboard.press('Enter');
    }
    const typed = ['7', '3', '5', '11'];
    await page.getByTitle('A: alle Einträge 0').click();
    expect(await read()).toEqual(['0', '0', '0', '0']);
    await page.keyboard.press('ControlOrMeta+z');
    expect(await read()).toEqual(typed);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    expect(await read()).toEqual(['0', '0', '0', '0']);
    await cell(page, 'A', 2, 1).click();
    await page.keyboard.press('ControlOrMeta+z');
    expect(await read()).toEqual(typed);

    // Der Ausdruck behält seinen eigenen Verlauf und ändert keine Zelle.
    await expression(page).click();
    await page.keyboard.type('2A');
    for (let step = 0; step < 4; step += 1) await page.keyboard.press('ControlOrMeta+z');
    await expect(expression(page)).toHaveValue('');
    await expect(expression(page)).toBeFocused();
    expect(await read()).toEqual(typed);

    // AC leert Ausdruck und Zelle in einem Schritt.
    await page.keyboard.type('2A');
    await cell(page, 'A', 1, 1).click();
    await page.locator('#clear').click();
    await expect(expression(page)).toHaveValue('');
    expect(await read()).toEqual(['', '3', '5', '11']);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(expression(page)).toHaveValue('2A');
    expect(await read()).toEqual(typed);
    // Danach geht es Eingabe für Eingabe weiter zurück.
    for (let step = 0; step < 4; step += 1) await page.keyboard.press('ControlOrMeta+z');
    expect(await read()).toEqual(['1', '0', '0', '1']);

    // Nach einem Vertipper geht es an der Schreibmarke weiter.
    await page.keyboard.type('1/34');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.type('5');
    await expect(cell(page, 'A', 1, 1)).toHaveValue('1/345');
});

test('holt mit Strg+Z zu einem Ausdruck auch das passende ANS zurück', async ({
    page,
    isMobile,
}) => {
    test.skip(isMobile, 'Telefone haben keine solche Tastatur');
    const hint = page.getByText('Ans = 7 wie in der früheren Rechnung');
    await expression(page).click();
    for (const source of ['7', 'Ans*2']) {
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.type(source);
        await page.keyboard.press('Enter');
    }
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Ans+1');
    await page.keyboard.press('ArrowUp');
    await expect(expression(page)).toHaveValue('Ans*2');
    await expect(hint).toBeVisible();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(expression(page)).toHaveValue('Ans+1');
    await expect(hint).toBeHidden();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(expression(page)).toHaveValue('Ans*2');
    await expect(hint).toBeVisible();
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('Enter');
    await expect(result(page).getByRole('heading')).toHaveText('Ans + 1 Ans = 14');
});

test('nimmt auf dem Telefon mit einer Taste zurück', async ({ page }) => {
    const undo = page.getByRole('button', { name: 'A: Rückgängig' });
    await expect(undo).toBeDisabled();
    await cell(page, 'A', 1, 2).click();
    await page.locator('.btn[data-value="7"]').click();
    await page.getByTitle('A: alle Einträge 0').click();
    await undo.click();
    await expect(cell(page, 'A', 1, 2)).toHaveValue('7');
    await cell(page, 'A', 1, 2).click();
    await page.locator('.btn[data-value="8"]').click();
    await page.locator('#clear').click();
    await undo.click();
    await page.locator('.btn[data-value="9"]').click();
    await expect(cell(page, 'A', 1, 2)).toHaveValue('89');
    for (const value of ['8', '7']) {
        await undo.click();
        await expect(cell(page, 'A', 1, 2)).toHaveValue(value);
    }
    await undo.click();
    await expect(cell(page, 'A', 1, 2)).toHaveValue('0');
    await expect(cell(page, 'A', 1, 1)).toHaveValue('1');
    await expect(undo).toBeDisabled();
});

test('zeigt und fokussiert eine fehlerhafte Zelle auf einem anderen Blatt', async ({ page }) => {
    await page.getByRole('tab', { name: 'B 2×2' }).click();
    await cell(page, 'B', 1, 2).fill('1/0');
    await page.getByRole('tab', { name: 'A 2×2' }).click();
    await expression(page).fill('A+B');
    await expression(page).press('Enter');
    await expect(page.getByRole('alert')).toHaveText(
        'B, Zeile 1, Spalte 2: „1/0“ ist keine gültige Zahl: Division durch null.',
    );
    await expect(cell(page, 'B', 1, 2)).toBeFocused();
    await page.keyboard.type('4');
    await expect(cell(page, 'B', 1, 2)).toHaveValue('4');
    await expect(page.getByRole('alert')).toBeHidden();
});

test('bleibt auf schmalen Bildschirmen lesbar', async ({ page }) => {
    const toolbar = page.locator('#matrix-panel-A .matrix-toolbar');
    for (const width of [320, 360, 381, 390, 412, 480]) {
        await page.setViewportSize({ width, height: 740 });
        const { height = 0 } = (await toolbar.boundingBox()) ?? {};
        expect(height, `Werkzeugleiste bei ${width} px in einer Zeile`).toBeLessThan(40);
    }
    await expression(page).fill('(2A + 3B)·(C − 5E)⁻¹ − 3E + D²·Aᵀ + 2A·B·C·D + A·B·C');
    await expression(page).press('Enter');
    for (const width of [320, 412, 560]) {
        await page.setViewportSize({ width, height: 640 });
        for (const name of ['Bruch', 'Dezimal']) {
            const key = page.getByRole('button', { name, exact: true });
            const hidden = await key.evaluate(
                (element) => element.scrollWidth - element.clientWidth,
            );
            expect(hidden, `${name} bei ${width} px`).toBeLessThanOrEqual(0);
        }
        await expectAccessible(page);
    }
});

test('zeigt das Winkelmaß der Zellen und schaltet es um', async ({ page }) => {
    await cell(page, 'A', 1, 1).fill('cos(60)');
    await page.getByRole('button', { name: /^Determinante/ }).click();
    await expect(result(page).getByRole('heading', { name: 'det(A) DEG' })).toBeVisible();
    await expect(result(page).locator('.matrix-scalar')).toHaveText('1/2');
    await page.getByRole('tab', { name: 'A 2×2' }).click();
    const key = page.locator('#matrix-panel-A [data-matrix-angle]');
    await expect(key).toBeInViewport({ ratio: 1 });
    await key.click();
    await expect(key).toHaveText('RAD');
    await page.getByRole('button', { name: /^Determinante/ }).click();
    await expect(result(page).locator('.matrix-scalar')).toHaveText('≈ −0.95241298');
    await expectAccessible(page);
});

test('zeigt große Matrizen vollständig oder scrollbar', async ({ page }) => {
    await page.getByLabel('Zeilen von A').selectOption('8');
    await page.getByLabel('Spalten von A').selectOption('8');
    await cell(page, 'A', 8, 8).click();
    await expect(cell(page, 'A', 8, 8)).toBeInViewport({ ratio: 1 });
    await page.locator('#matrix-panel-A').getByRole('button', { name: 'Zufall' }).click();
    await page.getByRole('button', { name: /^Inverse/ }).click();
    await expect(result(page).getByText(/^det\(A\) = /)).toBeVisible();
    await expectAccessible(page);
});

test('erklärt den Rechenweg und wechselt die Zahlendarstellung', async ({ page }) => {
    await cell(page, 'A', 1, 1).fill('3');
    await page.getByRole('button', { name: /^Inverse/ }).click();
    await result(page).getByText('Rechenweg (1 Schritt)').click();
    await expect(result(page).getByText('Z₁ ÷ 3')).toBeVisible();
    await page.getByRole('button', { name: 'Dezimal' }).click();
    expect(await rows(page)).toEqual(['0.333333 0', '0 1']);
    await expect(result(page).getByText('Z₁ ÷ 3')).toBeVisible();
});

for (const theme of ['dark', 'light'] as const) {
    test(`Eingabe, Fehler und Eigenwerte sind barrierefrei (${theme})`, async ({ page }) => {
        if (theme === 'light') await page.locator('#theme-toggle').click();
        await cell(page, 'A', 1, 2).fill('abc');
        await page.getByRole('button', { name: /^Determinante/ }).click();
        await expect(page.getByRole('alert')).toContainText('Zeile 1, Spalte 2');
        await expectAccessible(page);

        await cell(page, 'A', 1, 2).fill('1');
        await page.getByRole('button', { name: /^Eigenwerte/ }).click();
        await expectAccessible(page);

        // Hinweis auf eine geänderte Matrix, aufgeklappter Verlauf und falscher Ausdruck
        await page.getByRole('tab', { name: 'A 2×2' }).click();
        await cell(page, 'A', 1, 1).fill('√2');
        await page.getByRole('tab', { name: 'Ergebnis' }).click();
        await expect(result(page).getByText('A wurde seitdem geändert.')).toBeVisible();
        await result(page).getByText('Verlauf (1)').click();
        await expression(page).fill('A+');
        await expression(page).press('Enter');
        await expect(expression(page)).toHaveAttribute('aria-invalid', 'true');
        await expectAccessible(page);
    });
}
