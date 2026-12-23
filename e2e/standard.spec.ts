import { expect } from '@playwright/test';
import { expectAccessible, test } from './test.ts';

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
