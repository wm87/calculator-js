import { expect } from '@playwright/test';
import { expectAccessible, openTab, test } from './test.ts';

test.beforeEach(async ({ page }) => {
    await openTab(page, 'BIN');
    await page.locator('[data-base-converter]').waitFor();
});

test('rechnet mit gemischten Basen und zeigt das Bitfeld', async ({ page }) => {
    await page.locator('#display').fill('0xF0 or 0b1010');
    await expect(page.locator('[data-base-status]')).toHaveText('0xF0 OR 0b1010 = 250');
    await expect(page.locator('[data-base-out="HEX"]')).toHaveText('FA');
    await page.locator('[data-radix-width="16"]').click();
    await expect(page.locator('[data-bit]')).toHaveCount(16);
});

test('schaltet Bits mit Maus und Tastatur um', async ({ page }) => {
    await page.locator('[data-radix-width="8"]').click();
    await page.locator('#display').fill('0');
    await page.locator('[data-bit="7"]').click();
    await expect(page.locator('#display')).toHaveValue('-128');
    await page.keyboard.press('End');
    await page.keyboard.press('Space');
    await expect(page.locator('#display')).toHaveValue('-127');
    await expect(page.locator('[data-bit="0"]')).toBeFocused();
});

test('gibt hexadezimale Ziffern über das Untermenü ein', async ({ page }) => {
    await expect(page.locator('[data-radix-digit="A"]')).toBeHidden();
    await page.locator('[data-base-mode="HEX"]').click();
    for (const digit of ['C', 'A', 'F', 'E']) {
        await page.locator(`[data-radix-digit="${digit}"]`).click();
    }
    await expect(page.locator('[data-base-out="DEC"]')).toHaveText('51 966');
});

for (const tab of ['IEEE 754', 'Rechenweg']) {
    test(`${tab} ist barrierefrei`, async ({ page }) => {
        await page.locator('#display').fill('0.1');
        await page.getByRole('tab', { name: tab }).click();
        await expectAccessible(page);
    });
}

test('zeigt 128 Bit auch auf schmalen Bildschirmen ohne seitliches Rollen', async ({
    page,
    isMobile,
}) => {
    test.skip(!isMobile, 'Nur für Telefone');
    await page.setViewportSize({ width: 320, height: 568 });
    await page.locator('[data-radix-width="128"]').click();
    await page.locator('#display').fill('-1');
    await expect(page.locator('[data-bit]')).toHaveCount(128);
    await expectAccessible(page);
});
