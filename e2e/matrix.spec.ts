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
    expect(await rows(page)).toEqual(['-2 1', '3/2 -1/2']);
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
    expect(await rows(page)).toEqual(['-1 0', '0 -1']);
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
    expect(await rows(page)).toEqual(['-24 18 5', '20 -15 -4', '-5 4 1']);
    await page.getByRole('button', { name: 'Tabelle' }).click();
    await expect(page.locator('.copy-feedback')).toHaveText('Kopiert');
    await expect(page.locator('body')).toHaveAttribute(
        'data-copied',
        '-24\t18\t5\n20\t-15\t-4\n-5\t4\t1\n\n1',
    );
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
    });
}
