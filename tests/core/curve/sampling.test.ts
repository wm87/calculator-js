import { describe, expect, it } from 'vitest';
import {
    angleTicks,
    chooseHeight,
    formatAngle,
    sampleCurve,
    valuesOf,
} from '../../../src/core/curve/sampling.ts';
import { scanBreaks, scanZeros } from '../../../src/core/curve/scan.ts';

const view = { from: -5, to: 5, low: -5, high: 5 };

describe('Abtastung', () => {
    it('setzt an Krümmungen mehr Punkte als auf Geraden', () => {
        const line = sampleCurve((x) => x, view);
        const wave = sampleCurve((x) => 5 * Math.sin(20 * x), view);
        expect(wave.length).toBeGreaterThan(2 * line.length);
        expect(line.map(({ x }) => x)).toEqual(line.map(({ x }) => x).toSorted((a, b) => a - b));
    });

    it('unterbricht an Polen und kürzt weit entfernte Werte', () => {
        const points = sampleCurve((x) => 1 / x, view, [0]);
        expect(points.find(({ x }) => x === 0)?.y).toBeNull();
        const values = points.flatMap(({ y }) => (y === null ? [] : [y]));
        expect(Math.max(...values)).toBe(15);
        expect(Math.min(...values)).toBe(-15);
    });

    it('zeichnet bis dicht an den Rand des Definitionsbereichs', () => {
        const defined = sampleCurve((x) => Math.sqrt(x), view).filter(({ y }) => y !== null);
        expect(defined[0]?.x).toBeLessThan(0.001);
    });
});

describe('sichtbarer Wertebereich', () => {
    it('lässt sich von Polen nicht verzerren', () => {
        const { low, high } = chooseHeight(valuesOf((x) => 1 / x, -5, 5));
        expect(high).toBeLessThan(20);
        expect(low).toBeGreaterThan(-20);
    });

    it('enthält die x-Achse und besondere Punkte', () => {
        expect(chooseHeight([3, 4, 5]).low).toBe(0);
        expect(
            chooseHeight(
                Array.from({ length: 100 }, () => 1),
                [1.5],
            ).high,
        ).toBeGreaterThan(1);
        expect(chooseHeight([])).toEqual({ low: -1, high: 1 });
    });
});

describe('Achse in Vielfachen von π', () => {
    it.each([
        [0, '0'],
        [12, 'π'],
        [-18, '−3π/2'],
        [4, 'π/3'],
        [24, '2π'],
        [1, 'π/12'],
        [9, '3π/4'],
        [10, '5π/6'],
    ])('%d Zwölftel sind %s', (twelfths, expected) => {
        expect(formatAngle(twelfths)).toBe(expected);
    });

    it('wählt die Schrittweite passend zum Ausschnitt', () => {
        const labels = angleTicks(-2 * Math.PI, 2 * Math.PI, 10)?.map(({ label }) => label);
        expect(labels).toEqual(['−2π', '−3π/2', '−π', '−π/2', '0', 'π/2', 'π', '3π/2', '2π']);
        expect(angleTicks(0, 1e6, 10)).toBeNull();
        expect(angleTicks(0, 0.01, 10)).toBeNull();
    });
});

describe('numerische Suche', () => {
    const interval = { from: -5, to: 5 };

    it('findet Nullstellen, aber keine auf Abschnitten', () => {
        expect(scanZeros((x) => (x - 1) * (x + 2), interval)).toEqual([-2, 1]);
        expect(scanZeros((x) => Math.cos(x), interval)[2]).toBeCloseTo(Math.PI / 2, 12);
        expect(scanZeros((x) => x, interval)).toEqual([0]);
        expect(scanZeros(() => 0, interval)).toEqual([]);
    });

    it('findet Sprünge und Ränder, aber keine in glatten Kurven', () => {
        expect(scanBreaks(Math.floor, interval)).toEqual([-4, -3, -2, -1, 0, 1, 2, 3, 4, 5]);
        expect(scanBreaks((x) => Math.log(x), interval)).toEqual([0]);
        for (const f of [Math.sin, Math.exp, (x: number) => x ** 4, (x: number) => Math.abs(x)]) {
            expect(scanBreaks(f, interval)).toEqual([]);
        }
    });
});
