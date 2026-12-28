import { expect } from '@playwright/test';
import { cutChoices, enlargeText, expectAccessible, openTab, test } from './test.ts';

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

test('führt mit Pfeil hoch und runter auch bei zwei Bytes je Zeile in die Nachbarzeile', async ({
    page,
    isMobile,
}) => {
    test.skip(isMobile, 'Die Breite steht unten');
    await page.setViewportSize({ width: 512, height: 900 });
    await page.locator('[data-radix-width="32"]').click();
    await page.locator('#display').fill('0');
    const bit = (index: number) => page.locator(`[data-bit="${index}"]`);
    const [first, second] = [await bit(31).boundingBox(), await bit(23).boundingBox()];
    expect(first?.y).toBe(second?.y);
    await bit(31).focus();
    for (const [key, expected] of [
        ['ArrowDown', 15],
        ['ArrowDown', 15],
        ['ArrowRight', 14],
        ['ArrowUp', 30],
        ['ArrowUp', 30],
    ] as const) {
        await page.keyboard.press(key);
        await expect(bit(expected)).toBeFocused();
    }
});

const BYTE_SWAP = [
    '(0x00112233445566778899AABBCCDDEEFF AND 0xFF00FF00FF00FF00FF00FF00FF00FF00) >>> 8 OR ',
    '(0x00112233445566778899AABBCCDDEEFF AND 0x00FF00FF00FF00FF00FF00FF00FF00FF) << 8',
].join('');

for (const [width, height] of [
    [320, 568],
    [568, 320],
    [1280, 800],
] as const) {
    test(`lässt neben einer langen Meldung Platz für das Ergebnis: ${width} × ${height}`, async ({
        page,
        isMobile,
    }) => {
        test.skip(isMobile, 'Die Größe steht oben');
        await page.setViewportSize({ width, height });
        const message = page.locator('[data-base-status]');
        // Schon vor der ersten Meldung bekannt, sonst würde diese nicht vorgelesen.
        expect(await message.evaluate((element) => element.checkVisibility())).toBe(true);
        await page.locator('[data-radix-width="128"]').click();
        await page.locator('#display').fill(BYTE_SWAP);
        await expect(message).toContainText('= ');
        const bottomOf = (selector: string) =>
            page.locator(selector).evaluate((element) => element.getBoundingClientRect().bottom);
        expect(await bottomOf('[data-base-status]')).toBeLessThanOrEqual(await bottomOf('#view2'));
        const panel = page.locator('#radix-panel-number');
        expect((await panel.boundingBox())?.height).toBeGreaterThan(30);
        if (width > 1000) return;
        await message.focus();
        await expect(message).toBeFocused();
        await page.keyboard.press('End');
        await expect
            .poll(() =>
                message.evaluate(
                    ({ scrollHeight, scrollTop, clientHeight }) =>
                        scrollHeight - scrollTop - clientHeight,
                ),
            )
            .toBeLessThan(2);
    });
}

test('drückt eine einzeilige Meldung in keinem Modus unter ihre Zeile', async ({
    page,
    isMobile,
}) => {
    test.skip(isMobile, 'Die Größe steht unten');
    // In STD steht über der Meldung noch die Vorschau; dort ist der Platz am knappsten.
    await openTab(page, 'STD');
    for (const [width, height] of [
        [320, 568],
        [360, 560],
    ] as const) {
        await page.setViewportSize({ width, height });
        await page.locator('#display').fill('q+1');
        await page.locator('#execute').click();
        const message = page.locator('.report-message:visible');
        await expect(message).toContainText('zuweisen');
        await expect(message).not.toHaveAttribute('tabindex');
        const hidden = await message.evaluate(
            ({ scrollHeight, clientHeight }) => scrollHeight - clientHeight,
        );
        expect(hidden).toBe(0);
    }
});

/** Rollstände, bei denen sich das Bitfeld am leichtesten verschiebt */
const SCROLL_POSITIONS = {
    'am Anfang': () => 0,
    'mit angeschnittener Ausgabe': (panel: Element) => {
        const output = panel.querySelector('[data-base-out="BIN"]')?.getBoundingClientRect();
        return (output?.bottom ?? 0) - panel.getBoundingClientRect().top - 10;
    },
    'am Ende': (panel: Element) => panel.scrollHeight,
} as const;

for (const [width, bit, position] of [
    [64, 55, 'am Anfang'],
    [64, 63, 'mit angeschnittener Ausgabe'],
    [128, 127, 'mit angeschnittener Ausgabe'],
    [8, 1, 'am Ende'],
    [64, 1, 'am Ende'],
] as const) {
    // Ein gelöschtes hohes Bit verkürzt die Ausgaben; mit dem Ausdruck verschwindet die Meldung.
    for (const start of [5n, 5n | (1n << BigInt(bit))]) {
        test(`schaltet Bit ${bit} von ${width} ${position} an derselben Stelle um: ${start}`, async ({
            page,
        }) => {
            await page.locator(`[data-radix-width="${width}"]`).click();
            await page.locator('[data-radix-signed]').click();
            await page.locator('#display').fill(`${start} + 0`);
            const panel = page.locator('#radix-panel-number');
            const top = await panel.evaluate(SCROLL_POSITIONS[position]);
            await panel.evaluate((element, value) => {
                element.scrollTop = value;
            }, top);
            const target = page.locator(`[data-bit="${bit}"]`);
            await target.scrollIntoViewIfNeeded();
            const box = await target.boundingBox();
            if (box === null) throw new Error('Das Bit ist nicht zu sehen');
            const other = String(start ^ (1n << BigInt(bit)));
            for (const expected of [other, String(start), other]) {
                await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
                await expect(page.locator('#display')).toHaveValue(expected);
            }
        });
    }
}

test('verschiebt das Bitfeld auch beim Kopieren nicht', async ({ page }) => {
    await page.locator('#display').fill('5');
    const bit = page.locator('[data-bit="7"]');
    const before = await bit.boundingBox();
    await page.getByRole('button', { name: 'HEX kopieren' }).click();
    await expect(page.locator('#radix-panel-number .copy-feedback')).not.toBeEmpty();
    expect(await bit.boundingBox()).toEqual(before);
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
        // Eine quad-Zahl hat über hundert Ziffern, die umbrechen müssen.
        if (tab === 'IEEE 754') await page.locator('[data-radix-float]').selectOption('binary128');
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

test('zeigt das Bitfeld auch in der schmalsten Anzeige ohne seitliches Rollen', async ({
    page,
    isMobile,
}) => {
    test.skip(isMobile, 'Die Fenstergröße bestimmt der Test selbst');
    // Schmaler ist die Anzeige nie: Ab hier stehen Anzeige und Tasten nebeneinander.
    await page.setViewportSize({ width: 521, height: 600 });
    await page.locator('#display').fill('0xF0F0');
    await expect(page.locator('[data-bit]')).toHaveCount(16);
    const hidden = await page
        .getByRole('tabpanel', { name: 'Zahl' })
        .evaluate((panel) => panel.scrollWidth - panel.clientWidth);
    expect(hidden).toBe(0);
    await expectAccessible(page);
});

for (const [width, height, percent] of [
    [521, 600, 100],
    [390, 844, 200],
] as const) {
    test(`nennt Format und Eingabe ganz: ${width} × ${height}, ${percent} %`, async ({
        page,
        isMobile,
    }) => {
        test.skip(isMobile, 'Die Fenstergröße bestimmt der Test selbst');
        await page.setViewportSize({ width, height });
        await enlargeText(page, percent);
        await openTab(page, 'IEEE 754');
        expect(await cutChoices(page)).toEqual([]);
    });
}
