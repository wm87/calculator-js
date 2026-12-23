import { expect } from '@playwright/test';
import { expectAccessible, openTab, test } from './test.ts';

test.beforeEach(async ({ page }) => {
    await openTab(page, 'TRIG');
    await page.locator('[data-trig-input]').waitFor();
});

test('dreht den Winkel im Einheitskreis durch Ziehen', async ({ page }) => {
    await page.locator('[data-trig-input]').fill('sin(0)');
    const circle = await page.locator('.unit-circle').boundingBox();
    const slider = page.getByRole('slider', { name: 'Winkel im Einheitskreis' });
    const start = await slider.locator('.circle-point').boundingBox();
    if (circle === null || start === null) throw new Error('Einheitskreis fehlt');
    const [centerX, centerY] = [circle.x + circle.width / 2, circle.y + circle.height / 2];
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(centerX + 40, centerY - 40, { steps: 4 });
    await page.mouse.move(centerX - 1, centerY - 60, { steps: 4 });
    await expect(slider).toHaveAttribute('aria-valuetext', '90°, auf einer Achse');
    await page.mouse.up();
    await page.mouse.move(centerX - 60, centerY);
    // Eine eingegebene Winkelfunktion bleibt beim Drehen stehen.
    await expect(page.locator('[data-trig-input]')).toHaveValue('sin(90)');
    await expect(page.locator('[data-trig-result]')).toContainText('1');

    await slider.press('PageUp');
    await expect(page.locator('[data-trig-input]')).toHaveValue('sin(105)');
});

test('zeigt exakte Werte und alle Lösungen', async ({ page }) => {
    await page.locator('[data-trig-input]').fill('2·sin(x)² = 1');
    await expect(page.locator('.circle-solution')).toHaveCount(4);
    await page.locator('[data-trig-input]').fill('cos(30)');
    await expect(page.locator('[data-trig-result] msqrt')).toBeVisible();
});

test('zeichnet beide Dreiecke zu SSW', async ({ page }) => {
    await page.getByRole('tab', { name: 'Dreieck' }).click();
    await page.getByRole('button', { name: 'zwei Lösungen' }).click();
    const figure = page.getByRole('img', { name: /^Dreieck mit a = 5, b = 8/ });
    await expect(figure).toHaveAccessibleName(/c = 9\.928/);
    await page.getByRole('button', { name: 'Lösung 2' }).click();
    await expect(figure).toHaveAccessibleName(/c = 3\.928/);
    // Keine Beschriftung ragt aus der Zeichnung.
    const isInside = await figure.evaluate((svg) => {
        const frame = svg.getBoundingClientRect();
        return [...svg.querySelectorAll('text')]
            .map((label) => label.getBoundingClientRect())
            .every(
                ({ left, right, top, bottom }) =>
                    left >= frame.left &&
                    right <= frame.right &&
                    top >= frame.top &&
                    bottom <= frame.bottom,
            );
    });
    expect(isInside).toBe(true);
});

for (const theme of ['dark', 'light'] as const) {
    for (const tab of ['Werte', 'Rechenweg', 'Dreieck']) {
        test(`${tab} ist barrierefrei (${theme})`, async ({ page }) => {
            if (theme === 'light') await page.locator('#theme-toggle').click();
            await page.locator('[data-trig-input]').fill('sin(930)');
            await page.locator('#execute').click();
            await page.getByRole('tab', { name: tab }).click();
            if (tab === 'Dreieck') {
                await page.getByRole('button', { name: 'zwei Lösungen' }).click();
            }
            for (const details of await page.locator('#view4 summary:visible').all()) {
                await details.click();
            }
            await expectAccessible(page);
        });
    }
}
