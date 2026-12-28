import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decimalsOf } from '../../src/core/fractal/exact-orbit.ts';
import { formatFixed, parseFixed, toFixed } from '../../src/core/fractal/fixed.ts';
import type { FractalName } from '../../src/core/fractal/kinds.ts';
import { analysePoint, type PointReport } from '../../src/core/fractal/point.ts';
import type { FixedPoint } from '../../src/core/fractal/reference.ts';
import { explainPoint, factsOf } from '../../src/fractal/point-panel.ts';

const fixed = (text: string): bigint => {
    const value = parseFixed(text);
    if (value === null) throw new Error(text);
    return value;
};
const at = (re: string, im = '0'): FixedPoint => ({ re: fixed(re), im: fixed(im) });

const analyse = (fractal: FractalName, point: FixedPoint, seed = at('0')): PointReport =>
    analysePoint(fractal, point, seed, 0.005, 50_000);
const fact = (report: PointReport, label: string): string | undefined =>
    new Map(factsOf(report, 6)).get(label);
const conclusion = (report: PointReport): string =>
    explainPoint(report).lastElementChild?.textContent ?? '';

/** Ein Bericht mit vorgegebenem λ, für Beträge, die keine Rechnung genau trifft */
const withMultiplier = (re: number, preperiod = 0): PointReport => {
    const report = analyse('julia', at('1'));
    if (report.fate.type !== 'periodic') throw new Error('Zyklus erwartet');
    return { ...report, fate: { ...report.fate, preperiod, multiplier: { re, im: 0 } } };
};

describe('Rechenweg zu Zyklen', () => {
    // λ von Hand: d·z^(d−1), über den Zyklus multipliziert
    it.each([
        ['julia', at('1'), at('0'), '2'],
        ['julia', at('2'), at('-2'), '4'],
        ['julia', at('-1'), at('-2'), '2'],
        ['julia', at('-1', '1'), at('0', '1'), '≈ 5.65685'],
        ['julia', at('0.5', '0.5'), at('0.5'), '≈ 1.41421'],
        ['multibrot3Julia', at('1'), at('0'), '3'],
    ] as const)('%s: Start auf einem abstoßenden Zyklus (Fall %#)', (name, point, seed, size) => {
        const report = analyse(name, point, seed);
        expect(fact(report, '|λ|')).toBe(`${size} > 1, der Zyklus stößt ab`);
        expect(conclusion(report)).toContain('z₀ liegt von Anfang an genau auf einem Zyklus');
        expect(conclusion(report)).toContain('Er stößt ab');
        expect(conclusion(report)).not.toMatch(/zieht|nähert|Misiurewicz/);
    });

    it.each([
        [at('0.5'), at('0.25'), 'z₀ liegt von Anfang an genau'],
        [at('-0.5'), at('-0.75'), 'z₀ liegt von Anfang an genau'],
        [at('-0.5'), at('0.25'), 'Nach einem Schritt liegt die Bahn genau'],
        [at('0.5'), at('-0.75'), 'Nach einem Schritt liegt die Bahn genau'],
    ])('neutrale Zyklen ziehen weder an, noch stoßen sie ab (Fall %#)', (point, seed, start) => {
        const report = analyse('julia', point, seed);
        expect(fact(report, '|λ|')).toBe('≈ 1, der Zyklus ist neutral');
        expect(conclusion(report)).toContain(start);
        expect(conclusion(report)).toContain('Er ist neutral');
        expect(conclusion(report)).not.toContain('Misiurewicz');
    });

    it('nennt nur Parameter Misiurewicz-Punkte', () => {
        const parameter = analyse('mandelbrot', at('0', '1'));
        expect(conclusion(parameter)).toContain('Nach 2 Schritten liegt die Bahn genau');
        expect(conclusion(parameter)).toContain('Misiurewicz-Punkte liegen auf dem Rand der Menge');
        const start = analyse('julia', at('0'), at('0', '1'));
        expect(conclusion(start)).toContain('Nach 2 Schritten liegt die Bahn genau');
        expect(conclusion(start)).toContain('Solche Punkte liegen in der Julia-Menge');
        expect(conclusion(start)).not.toContain('Misiurewicz');
    });

    it.each<[FractalName, FixedPoint, FixedPoint, string, string | undefined]>([
        // Ohne Ableitung: Tricorn und Burning Ship sind nicht holomorph.
        [
            'tricorn',
            at('0.2'),
            at('0'),
            'Die Bahn nähert sich einem anziehenden Zyklus der Länge 1 und bleibt damit für immer beschränkt.',
            undefined,
        ],
        [
            'burningShip',
            at('-0.5'),
            at('0'),
            'Die Bahn nähert sich einem anziehenden Zyklus der Länge 1 und bleibt damit für immer beschränkt.',
            undefined,
        ],
        [
            'tricorn',
            at('-2'),
            at('0'),
            'Nach 2 Schritten liegt die Bahn genau auf einem Zyklus der Länge 1 und bleibt dort für immer.',
            '2',
        ],
        [
            'burningShip',
            at('0'),
            at('0'),
            'c liegt von Anfang an genau auf einem Zyklus der Länge 1 und bleibt dort für immer.',
            undefined,
        ],
        [
            'julia',
            at('1'),
            at('-1'),
            'Nach einem Schritt liegt die Bahn genau auf einem Zyklus der Länge 2 und bleibt dort für immer. Er zieht an: Auch die Bahnen benachbarter Punkte laufen auf ihn zu.',
            '1',
        ],
    ])('%s: unterscheidet Annäherung und genauen Treffer (Fall %#)', (...entry) => {
        const [name, point, seed, expected, preperiod] = entry;
        const report = analyse(name, point, seed);
        expect(conclusion(report)).toBe(`Schluss${expected}`);
        expect(fact(report, 'Vorperiode')).toBe(preperiod);
    });

    it('erklärt anziehende Zyklen wie bisher', () => {
        const report = analyse('mandelbrot', at('-0.12', '0.745'));
        expect(fact(report, '|λ|')).toContain('< 1, der Zyklus zieht an');
        expect(conclusion(report)).toContain('Die Bahn nähert sich einem Zyklus der Länge 3');
    });

    it.each([
        [0.9999999, '0.9999999 < 1, der Zyklus zieht an'],
        [1.0000001, '1.0000001 > 1, der Zyklus stößt ab'],
        [-1, '≈ 1, der Zyklus ist neutral'],
        [1 - 1e-13, '≈ 1, der Zyklus ist neutral'],
    ])('schreibt |λ| = |%d| ohne Widerspruch', (re, expected) => {
        expect(fact(withMultiplier(re), '|λ|')).toBe(expected);
    });

    it.each([
        // Zum Fixpunkt z = z² + c gehört λ = 2z = 1 − √(1 − 4c).
        ['mandelbrot', at('-0.65'), '≈ −0.897367 + 0i', '≈ 0.897367 < 1, der Zyklus zieht an'],
        ['mandelbrot', at('0.1'), '≈ 0.225403 + 0i', '≈ 0.225403 < 1, der Zyklus zieht an'],
        // Genau geschlossene Zyklen: 0 ↦ −1 ↦ 0 und der Fixpunkt 2 zu c = −2
        ['mandelbrot', at('-1'), '0 + 0i', '0 < 1, der Zyklus zieht an'],
        ['mandelbrot', at('-2'), '4 + 0i', '4 > 1, der Zyklus stößt ab'],
    ] as const)('%s: kennzeichnet ein gerundetes λ (Fall %#)', (name, point, value, size) => {
        const report = analyse(name, point);
        expect(fact(report, 'Multiplikator λ')).toBe(value);
        expect(fact(report, '|λ|')).toBe(size);
    });

    it('nennt die Konstante, zu der ein Startwert gehört', () => {
        const seed = at('-0.390540870218', '-0.586787907347');
        expect(fact(analyse('julia', at('0'), seed), 'c')).toBe(
            '−0.390540870218 − 0.586787907347i',
        );
        expect(
            factsOf(analyse('mandelbrot', at('0.1')), 4).filter(([label]) => label === 'c'),
        ).toEqual([['c', '0.1 + 0i']]);
    });
});

describe('decimalsOf', () => {
    it('zählt genau die geschriebenen Stellen', async () => {
        await fc.assert(
            fc.property(
                fc.stringMatching(/^\d{0,250}[1-9]$/),
                fc.stringMatching(/^\d{0,60}[1-9]$/),
                (re, im) => {
                    const point = at(`-0.${re}`, `0.${im}`);
                    expect(decimalsOf(point)).toBe(Math.max(re.length, im.length));
                },
            ),
        );
        expect(decimalsOf(at('0'))).toBe(0);
        expect(decimalsOf(at('-2', '1'))).toBe(0);
    });

    it('reicht auch für Zahlen, die keine kurzen Dezimalzahlen sind', async () => {
        await fc.assert(
            fc.property(fc.double({ min: -2, max: 2, noNaN: true }), (value) => {
                const point = { re: toFixed(value) + 1n, im: 0n };
                expect(parseFixed(formatFixed(point.re, decimalsOf(point)))).toBe(point.re);
            }),
        );
    });
});
