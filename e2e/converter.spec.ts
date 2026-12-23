import { expect } from '@playwright/test';
import { expectAccessible, openTab, test } from './test.ts';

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
});

for (const tab of ['Tabelle', 'Rechenweg']) {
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
