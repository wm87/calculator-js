import { describe, expect, it, vi } from 'vitest';
import { integrateBetween, type DefiniteResult } from '../../../src/core/calculus/definite.ts';
import { bound, term } from './arbitrary.ts';

/*
 * Kein bekanntes Integral ist noch größer als die Fläche unter |f|. Damit die Probe trotzdem greift,
 * liefert die Flächenrechnung hier einen vorgegebenen Inhalt.
 */
const measured = vi.hoisted(() => ({ value: 0, error: 0 }));

vi.mock('../../../src/core/calculus/definite/area.ts', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/core/calculus/definite/area.ts')>()),
    areaOf: () => ({ exact: null, ...measured }),
}));

function integrateWithArea(source: string, value: number, error = 0): DefiniteResult {
    Object.assign(measured, { value, error });
    return integrateBetween(term(source), bound('0'), bound('2'), null);
}

/** Das Integral liegt bei 0,82 und ist nur geschätzt, denn neben 0 ist nichts eingeschlossen. */
const ESTIMATED = 'sin(x²)/√x';

describe('Vergleich von Integral und Fläche', () => {
    it.each([
        ['größer als das Integral', 1.4, 0],
        ['samt ihrem Fehler groß genug', 0.5, 0.5],
    ])('nennt den geschätzten Wert, wenn die Fläche %s ist', (_, value, error) => {
        const result = integrateWithArea(ESTIMATED, value, error);
        expect(result).toMatchObject({ type: 'value', area: { value } });
    });

    it('nennt keinen geschätzten Wert, der größer als die Fläche ist', () => {
        const result = integrateWithArea(ESTIMATED, 0.5);
        expect(result.type).toBe('imprecise');
    });

    it.each(['x²', '√(1+x³)'])(
        'lässt bei bewiesenen Werten wie ∫ %s dx die Fläche weg',
        (source) => {
            expect(integrateWithArea(source, 1)).toMatchObject({ type: 'value', area: null });
        },
    );
});
