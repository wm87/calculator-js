import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { searchPeaks, type PeakSearch } from '../../../src/core/calculus/definite/peaks.ts';
import type { Position } from '../../../src/core/calculus/definite/pieces.ts';
import { toFunction } from '../../../src/core/calculus/numeric.ts';
import { term } from './arbitrary.ts';

const at = (value: number): Position => ({ value, exact: null });
const search = (source: string, from: number, to: number): PeakSearch =>
    searchPeaks(term(source), toFunction, { from: at(from), to: at(to) });

describe('Suche nach schmalen Spitzen', () => {
    it.each<[string, number, number, readonly number[]]>([
        ['e^(-(x-1000)²)', -Infinity, Infinity, [1000]],
        ['e^(-(x+7000)²)', -Infinity, 0, [-7000]],
        ['1/cosh(x-5000)', 0, Infinity, [5000]],
        ['1/(x²-600x+90001)', 0, Infinity, [300]],
        ['e^(-10^6·(x-1/3)²)', 0, 1, [1 / 3]],
        ['1/(1+x²)+e^(-10^6·(x-1/3)²)', 0, Infinity, [1 / 3]],
        ['e^(-(x-400)²)+e^(-(x-700)²)', 0, Infinity, [400, 700]],
        ['100·e^(-((x-22)/3)²)+5·e^(-10^4·(x-13)²)', 0, Infinity, [13]],
    ])('findet die Spitzen von %s zwischen %s und %s', (source, from, to, expected) => {
        const { peaks, isComplete } = search(source, from, to);
        expect(isComplete).toBe(true);
        for (const position of expected) {
            const nearest = peaks.find((peak) => Math.abs(peak.at - position) < 4 * peak.width);
            expect(nearest).toBeDefined();
            expect(nearest?.width).toBeLessThan(10);
        }
    });

    it.each<[string, number, number]>([
        ['e^(-x²)', -Infinity, Infinity],
        ['x·e^(-x)', 0, Infinity],
        ['1/(1+x²)', -Infinity, Infinity],
        ['1/(x·ln(x)²)', 2, Infinity],
        ['ln(x)', 0, 1],
        ['cos(x)/(1+x²)', 0, Infinity],
        ['sin(x)/x', 0, Infinity],
    ])('teilt %s zwischen %s und %s nicht', (source, from, to) => {
        expect(search(source, from, to)).toMatchObject({ peaks: [], isComplete: true });
    });

    it('findet auch eine schwingende Spitze, wo immer sie liegt', async () => {
        const center = fc.integer({ min: 20, max: 1_000_000 });
        await fc.assert(
            fc.property(center, (a) => {
                const { peaks } = search(`cos(x)/(1+(x-${a})²)`, 0, Infinity);
                expect(peaks.some((peak) => Math.abs(peak.at - a) < 4)).toBe(true);
            }),
            { numRuns: 40 },
        );
    });

    it.each<[string, number, number]>([
        ['√x', 0, 5],
        ['1/√x', 0, 5],
        ['e^(-x)', 0, 5],
    ])('hält den Rand von %s nicht für eine Spitze', (source, from, to) => {
        expect(search(source, from, to)).toMatchObject({ peaks: [], isComplete: true });
    });

    it.each<[string, number, number]>([
        ['1/(1+(x/100)^300)', 100, 1000],
        ['x/(2+(x/50)^250)', 25, 500],
        ['x/(2+(x²/10000)^100)', 100, 200],
    ])('lässt sich von übergelaufenen Schranken für %s nicht beirren', (source, from, to) => {
        expect(search(source, from, to)).toMatchObject({ peaks: [], isComplete: true });
    });

    it.each<[string, number, number]>([
        ['x^1000/(1+x^1000)·erf(x)', 0, 10],
        ['(1-(x/3)^500)/(1+(x/3)^500)·erf(x)', 0, 10],
        ['(1-erf(100(x-20)))·√(1+x)', 0, 100],
    ])('weiß, dass %s zwischen %d und %d keine hat', (source, from, to) => {
        expect(search(source, from, to)).toMatchObject({ peaks: [], isComplete: true });
    });

    it('gibt zu, wenn nirgends etwas zu sehen ist', () => {
        expect(search('e^(-(x-10^17)²)', 0, Infinity).isComplete).toBe(false);
    });
});
