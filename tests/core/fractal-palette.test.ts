import { describe, expect, it } from 'vitest';
import {
    colorize,
    createColorTable,
    isPaletteName,
    PALETTE_NAMES,
} from '../../src/core/fractal-palette.ts';
import { INSIDE } from '../../src/core/fractal.ts';

function channels(color: number | undefined): number[] {
    return [...new Uint8Array(new Uint32Array([color ?? 0]).buffer)];
}

describe('createColorTable', () => {
    it.each(PALETTE_NAMES)('%s ist deckend und auch am Übergang stufenlos', (name) => {
        const colors = Array.from(createColorTable(name), channels);
        colors.forEach((color, index) => {
            const next = colors[(index + 1) % colors.length] ?? [];
            expect(color[3]).toBe(255);
            color.forEach((value, channel) => {
                expect(Math.abs(value - (next[channel] ?? 0))).toBeLessThanOrEqual(2);
            });
        });
    });

    it('kennt nur definierte Paletten', () => {
        expect(isPaletteName('ocean')).toBe(true);
        expect(isPaletteName('constructor')).toBe(false);
    });
});

describe('colorize', () => {
    it('schreibt ab dem Versatz und färbt das Innere fast schwarz', () => {
        const pixels = new Uint32Array(4);
        colorize(new Float32Array([INSIDE, 0, 1e6]), createColorTable('ocean'), pixels, 1);
        expect(pixels[0]).toBe(0);
        expect(channels(pixels[1])).toEqual([4, 6, 10, 255]);
        expect(channels(pixels[2])).toEqual([4, 12, 48, 255]);
        expect(channels(pixels[3])[3]).toBe(255);
    });
});
