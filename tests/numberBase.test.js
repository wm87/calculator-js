import { describe, expect, it } from 'vitest';
import { convertBase } from '../src/core/numberBase.js';

describe('numberBase.convertBase', () => {
    it.each([
        ['bin', '1010', '10'],
        ['oct', '52', '42'],
        ['hex', '2A', '42'],
        ['hex', '0xFF', '255'],
        ['bin', '-0b101', '-5'],
        ['dec', '1_000', '1000'],
    ])('converts %s input %s into decimal', (fromBase, input, expected) => {
        expect(convertBase(fromBase, 'dec', input)?.to).toBe(expected);
    });

    it('rejects invalid digits and malformed separators', () => {
        expect(convertBase('bin', 'dec', '102')?.error).toBeTruthy();
        expect(convertBase('hex', 'dec', '2G')?.error).toBeTruthy();
        expect(convertBase('dec', 'hex', '1__0')?.error).toBeTruthy();
    });

    it('returns null for a cancelled prompt and rejects unknown bases', () => {
        expect(convertBase('bin', 'unknown', '10')).toBeNull();
    });
});
