import { expect } from '@playwright/test';
import { cutChoices, enlargeText, expectAccessible, openTab, test } from './test.ts';

test.beforeEach(async ({ page }) => {
    await openTab(page, 'CONV');
    await page.locator('[data-conv-input]').waitFor();
});

test('versteht ganze Anfragen und stellt die Auswahl danach ein', async ({ page }) => {
    await page.locator('[data-conv-input]').fill('5 ft 11 in → cm');
    await expect(page.locator('[data-conv-output]')).toHaveText('180.34 cm');
    await expect(page.locator('[data-conv-from]')).toHaveValue('ft');
    await page.locator('[data-conv-to]').selectOption('m');
    await expect(page.locator('[data-conv-output]')).toHaveText('1.8034 m');
});

test('rechnet mit freien Einheiten und nennt unvereinbare Größen', async ({ page }) => {
    await page.locator('[data-conv-cat]').selectOption('custom');
    await page.locator('[data-conv-input]').fill('1');
    await page.locator('[data-conv-custom-from]').fill('kg·m²/s³');
    await page.locator('[data-conv-custom-to]').fill('W');
    await expect(page.locator('[data-conv-output]')).toHaveText('1 W');
    await page.locator('[data-conv-custom-to]').fill('J');
    await expect(page.locator('[data-conv-status]')).toContainText('lässt sich nicht');
    await expect(page.locator('[data-conv-custom-to]')).toHaveAttribute('aria-invalid', 'true');
});

test('lässt freie Einheiten auch neben einer Einheit im Wertfeld tippen', async ({ page }) => {
    await page.locator('[data-conv-input]').fill('5 kg·m/s²');
    const target = page.locator('[data-conv-custom-to]');
    await target.selectText();
    await target.pressSequentially('kN');
    await expect(target).toHaveValue('kN');
    await expect(target).toBeFocused();
    await expect(page.locator('output.conv-result')).toHaveText('5 kg·m/s² = 0.005 kN');
    await target.press('Backspace');
    await target.pressSequentially('p');
    await expect(page.locator('[data-conv-output]')).toHaveText('0.509858106489 kp');
});

test('behält das gewählte Ziel, während die Einheit entsteht', async ({ page }) => {
    await page.locator('[data-conv-cat]').selectOption('time');
    await page.locator('[data-conv-to]').selectOption('s');
    const input = page.locator('[data-conv-input]');
    await input.fill('');
    await input.pressSequentially('90 min');
    await expect(page.locator('output.conv-result')).toHaveText('90 min = 5400 s');
    await input.fill('100 km/h → m/s');
    await expect(page.locator('output.conv-result')).toHaveText('100 km/h ≈ 27.7777777778 m/s');
});

test('hält den Tastaturfokus auf der gewählten Tabellenzeile', async ({ page }) => {
    await page.getByRole('tab', { name: 'Tabelle' }).click();
    const target = page.getByRole('button', { name: 'Nach Zentimeter umrechnen: cm' });
    await target.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-conv-to]')).toHaveValue('cm');
    await expect(target).toBeFocused();
});

for (const tab of ['Ergebnis', 'Tabelle', 'Rechenweg']) {
    test(`${tab} ist barrierefrei`, async ({ page }) => {
        await page.locator('[data-conv-input]').fill('20 °C → °F');
        await page.getByRole('tab', { name: tab }).click();
        await expectAccessible(page);
    });
}

test('speichert die Vergleichstabelle', async ({ page }) => {
    await page.getByRole('tab', { name: 'Tabelle' }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'CSV' }).click();
    expect((await download).suggestedFilename()).toBe('umrechnung.csv');
});

test.describe('Schmale Fenster', () => {
    test.beforeEach(({ isMobile }) => {
        test.skip(isMobile, 'Die Fenstergröße bestimmt der Test selbst');
    });

    for (const [width, height, percent] of [
        [521, 600, 100],
        [700, 641, 100],
        [320, 568, 100],
        [390, 844, 200],
    ] as const) {
        const size = `${width} × ${height}, ${percent} %`;

        test(`teilen in der Tabelle keine Zahl auf zwei Zeilen auf: ${size}`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await enlargeText(page, percent);
            await page.locator('[data-conv-input]').fill('5 ft 11 in → cm');
            await page.getByRole('tab', { name: 'Tabelle' }).click();
            const table = page.getByRole('table', { name: '5 ft 11 in in allen Einheiten' });
            await expect(table.getByRole('row', { name: 'Fuß' })).toContainText('≈ 5.91666666667');
            const divided = await table.getByRole('cell').evaluateAll((cells) =>
                cells
                    .filter((cell) => {
                        const range = document.createRange();
                        range.selectNodeContents(cell);
                        return new Set([...range.getClientRects()].map(({ top }) => top)).size > 1;
                    })
                    .map(({ textContent }) => textContent),
            );
            expect(divided).toEqual([]);
        });

        test(`nennen Größe, Genauigkeit und Einheiten: ${size}`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await enlargeText(page, percent);
            for (const question of ['5 km → m', '7 l/100 km → mi/gal', '3 Tbit → GiB']) {
                await page.locator('[data-conv-input]').fill(question);
                expect(await cutChoices(page), question).toEqual([]);
            }
        });
    }
});
