import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps } from '../../../src/core/budget.ts';
import { derivativeOf } from '../../../src/core/calculus/differentiate.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { toFunction } from '../../../src/core/calculus/numeric.ts';
import { certainSignAt, valueAt } from '../../../src/core/calculus/precise.ts';
import {
    searchGaps,
    searchZeros,
    searchSingularPoints,
    singularPointsIn,
    TooManyZeros,
    zerosIn,
    type Zero,
} from '../../../src/core/calculus/zeros.ts';
import { smoothSource, term } from './arbitrary.ts';
import { fromDouble, FUNCTIONS, NOTHING, toDouble } from './oracle.ts';

const write = (zeros: readonly Zero[]): string =>
    zeros
        .map(({ exact, value }) => (exact === null ? value.toFixed(6) : formatTerm(exact)))
        .join('; ');

describe('zerosIn', () => {
    it.each([
        ['2x-3', -5, 5, '3/2'],
        ['x²-2', -5, 5, '−√(2); √(2)'],
        ['x²+1', -5, 5, ''],
        ['x²-2x+1', -5, 5, '1'],
        ['x^4-10x²+1', -9, 9, '−√(2) − √(3); √(2) − √(3); √(3) − √(2); √(2) + √(3)'],
        ['x³-3x+1', -5, 5, '-1.879385; 0.347296; 1.532089'],
        ['x³-π', -5, 5, 'π^(1/3)'],
        ['sin(x)', 0, 7, '0; π; 2·π'],
        ['tan(2x)', 0, 2, '0; π/2'],
        ['1+cos(x)', 0, 10, 'π; 3·π'],
        ['2sin(x)-1', 0, 4, 'π/6; (5·π)/6'],
        ['sin(x)+cos(x)', 0, 7, '(3·π)/4; (7·π)/4'],
        ['sin(x)+cos(x)+1', 0, 4, 'π'],
        ['sin(x)+2cos(x)+1', 0, 3, '2·arctan(3)'],
        ['3+sin(x)+cos(x)', 0, 9, ''],
        ['e^(2x)-3e^x+2', -5, 5, '0; ln(2)'],
        ['2^x-8', -5, 5, '3'],
        ['e^x+1', -5, 5, ''],
        ['ln(x)-1', 0, 9, 'e'],
        ['x·ln(x)', 0, 5, '0; 1'],
        ['√x-2', 0, 9, '4'],
        ['√x+2', 0, 9, ''],
        ['x^(1/3)·(x-1)²', -1, 5, '0; 1'],
        ['|x|-3', -5, 5, '−3; 3'],
        ['|x|+3', -5, 5, ''],
        ['arctan(x)-π/4', -5, 5, '1'],
        ['arctan(x)-2', -5, 5, ''],
        ['arctan(x)', -5, 5, '0'],
        ['cos²(x)-1/4', 0, 3.2, 'π/3; (2·π)/3'],
        ['cos(x)-2', 0, 9, ''],
        ['sin(x)-2', 0, 9, ''],
        ['tan(x)-1', 0, 7, 'π/4; (5·π)/4'],
        ['cos(x)-x', -3, 3, '0.739085'],
        ['cosh(x)', -5, 5, ''],
        ['arccos(x)', -1, 1, '1'],
        ['arcsin(x)-arcsin(x²-2)', -5, 5, '−1'],
        ['arcsin(x)+arcsin(x-3)', -5, 5, ''],
        ['arctan(x)-arctan(x²-2)', -5, 5, '−1; 2'],
        ['x^x-4', 1, 5, '2.000000'],
        ['x^√2', -5, 5, '0'],
        ['(x²-1)^π', -2, 2, '−1; 1'],
        ['x^√2-3', 0, 5, '3^(√(2)/2)'],
        ['x^√2+3', 0, 5, ''],
        ['x^(-π)', 0, 5, ''],
        ['x^(-π)-2', 0, 5, '1/2^(1/π)'],
        ['(x²-1)^√2-2', -3, 3, '−√(2^(√(2)/2) + 1); √(2^(√(2)/2) + 1)'],
        ['1+x^π', 0, Infinity, ''],
        ['e^x+x^π', 0, Infinity, ''],
        ['-e^x-x²', -Infinity, Infinity, ''],
        ['(x²-1)³', -5, 5, '−1; 1'],
        ['1/x', -5, 5, ''],
        ['7', -5, 5, ''],
        ['x³-√2·x', -5, 5, '−2^(1/4); 0; 2^(1/4)'],
        ['x³-π·x+1', -3, 3, '-1.914162; 0.329720; 1.584442'],
        ['x^4-√3·x³+0.5', -2, 3, '0.817767; 1.612882'],
        ['x^15-1', -2, 2, '1'],
        ['x^16-16', -2, 2, '−2^(1/4); 2^(1/4)'],
        ['x^16-x²-1', -2, 2, '-1.047369; 1.047369'],
        ['x^15-x', -2, 2, '−1; 0; 1'],
        ['(x²+1)^40-1', -2, 2, '0'],
        ['x^20-x+1', -10, 10, ''],
        ['x^4-2√2·x²+2', -5, 5, '−2^(1/4); 2^(1/4)'],
        ['(x-1)·(x²-π)·(x-1)', -5, 5, '−√(π); 1; √(π)'],
        ['x³-(2√2+π)·x²+(2+2√2·π)·x-2π', -9, 9, '√(2); π'],
        ['erf(x)-1/2', -9, 9, '0.476936'],
        ['Ei(x)', -9, 9, '0.372507'],
        ['x+sin(x)', 0, 5, '0'],
        ['x·cos(x)-sin(x)', 0, 10, '0; 4.493409; 7.725252'],
        ['√x-x²', 0, 5, '0; 1'],
        ['x^π-x²', 0, 3, '0; 1'],
        ['sin(2x)-sin(x)', 0, 6, '0; π/3; π; (5·π)/3'],
        ['ln(x)-x/e', -10, 10, 'e'],
        ['ln(x)-x+1', -5, 8, '1'],
        ['e^x-x-1', -1.1, 2, '0'],
        ['cosh(x)-1', -4.9, 5, '0'],
        ['cos(x)+x²/2-1', -5, 8, '0'],
        ['x-π+sin(x)', 0, 5, 'π'],
        ['sin(x)·cos(x)-1/2', 0, 6, 'π/4; (5·π)/4'],
        ['cos(3-x+x³)', -1.2, 1.2, ''],
        ['cot(x)', 0, 6, 'π/2; (3·π)/2'],
        ['|x|-x', -5, 5, ''],
        ['|x-1|+|x+1|-2', -20, 20, ''],
    ])('%s auf [%s, %s]: %s', (source, from, to, expected) => {
        const zeros = zerosIn(term(source), { from, to });
        expect(write(zeros)).toBe(expected);
        const f = toFunction(term(source));
        for (const { value } of zeros) {
            const y = f(value);
            if (!Number.isNaN(y)) expect(Math.abs(y)).toBeLessThan(1e-5);
        }
    });

    it.each([
        ['e^x-x-1+10^(-13)', []],
        ['e^x-x-1-10^(-13)', [-4.472136288332937e-7, 4.472135621666271e-7]],
        ['cos(x)-1+x²/2-10^(-20)', [-0.000022133638394, 0.000022133638394]],
        ['(x-10^(-9))·(e^x-1-2·10^(-9))', [1e-9, 2e-9]],
        ['sin(x)-10^(-12)·x', [0]],
        ['ln(x)-x^(1/10)', [3.0597266796208116, 3430631121407798.5]],
    ])('trennt bei %s, was dicht beieinander oder weit außen liegt', (source, expected) => {
        const { zeros, isComplete } = searchZeros(term(source), {
            from: source.startsWith('sin') ? -3 : -Infinity,
            to: source.startsWith('sin') ? 3 : Infinity,
        });
        expect(zeros).toHaveLength(expected.length);
        for (const [index, value] of expected.entries()) {
            expect((zeros[index]?.value ?? NaN) / (value || 1)).toBeCloseTo(value === 0 ? 0 : 1, 7);
        }
        expect(isComplete).toBe(true);
    });

    it('findet zu zufälligen Vorzeichenwechseln immer eine Nullstelle', async () => {
        const place = fc.double({ min: -6, max: 6, noNaN: true });
        await fc.assert(
            fc.property(smoothSource, place, place, (source, a, b) => {
                const f = term(source);
                fc.pre(!f.isConstant && Math.abs(a - b) > 1e-3);
                const [from, to] = [Math.min(a, b), Math.max(a, b)];
                let search;
                try {
                    search = searchZeros(f, { from, to });
                } catch (error) {
                    if (error instanceof TooManyZeros) return;
                    throw error;
                }
                const { zeros, isComplete, isFlat } = search;
                const value = toFunction(f);
                // Neben einer Nullstelle hat die Gleitkommazahl oft das falsche Vorzeichen.
                const isOpposed = (left: number, right: number): boolean => {
                    if (!(value(left) * value(right) < 0)) return false;
                    const [a, b] = [certainSignAt(f, left), certainSignAt(f, right)];
                    return a !== null && b !== null && a * b === -1;
                };
                // Gerundet darf die letzte Stelle nicht hinter dem Ende des Intervalls liegen.
                const steps = Array.from({ length: 401 }, (_, k) =>
                    Math.min(to, from + ((to - from) * k) / 400),
                );
                for (const [index, right] of steps.slice(1).entries()) {
                    const left = steps[index] ?? from;
                    if (!isComplete || isFlat || !isOpposed(left, right)) continue;
                    // Alle Bausteine sind stetig, also liegt dazwischen eine Nullstelle.
                    const isFound = zeros.some(
                        (zero) => zero.value >= left - 1e-9 && zero.value <= right + 1e-9,
                    );
                    expect(isFound, `${source} zwischen ${left} und ${right}`).toBe(true);
                }
                for (const zero of zeros) {
                    const y = valueAt(f, zero.value) ?? NaN;
                    const slope = valueAt(derivativeOf(f), zero.value) ?? NaN;
                    const margin = 1e-9 * (1 + (Number.isNaN(slope) ? 1e3 : Math.abs(slope)));
                    expect(Math.abs(y), `${source} bei ${zero.value}`).toBeLessThan(margin);
                }
            }),
            { numRuns: 120 },
        );
    });

    it('nennt offene Teile, wo sich Nullstellen häufen', () => {
        const { zeros, isComplete, open } = searchZeros(term('sin(1/x)'), { from: -10, to: 10 });
        expect(isComplete).toBe(false);
        expect(zeros.length).toBeGreaterThan(10);
        const [part] = open;
        expect(part?.from).toBeLessThan(0);
        expect(part?.to).toBeGreaterThan(0);
        // Außerhalb davon ist die Liste vollständig: 1/x = kπ
        const smallest = Math.min(...zeros.map(({ value }) => Math.abs(value)));
        expect(zeros).toHaveLength(2 * Math.round(1 / (Math.PI * smallest)));
    });

    it('verspricht bei einer nicht beweisbaren Doppelnullstelle keine Vollständigkeit', () => {
        // Ausmultipliziertes (x − ln 2)²·(x − π)
        const source = 'x³-(2·ln(2)+π)·x²+(ln(2)²+2π·ln(2))·x-π·ln(2)²';
        const { zeros, isComplete } = searchZeros(term(source), { from: -9, to: 9 });
        expect(isComplete).toBe(false);
        for (const expected of [Math.LN2, Math.PI]) {
            const distances = zeros.map(({ value }) => Math.abs(value - expected));
            expect(Math.min(...distances)).toBeLessThan(1e-12);
        }
    });

    it('meldet Abschnitte, auf denen der Term überall null ist', () => {
        const search = (source: string) => searchZeros(term(source), { from: -10, to: 10 });
        expect(search('|x|-x')).toMatchObject({ zeros: [], isFlat: true });
        expect(search('|x-1|+|x+1|-2')).toMatchObject({ zeros: [], isFlat: true });
        expect(search('|x-20|+x-20')).toMatchObject({ zeros: [], isFlat: true });
        expect(search('|x-20|-x+20')).toMatchObject({ zeros: [], isFlat: false });
        expect(search('sin(x)²+cos(x)²-1')).toMatchObject({ isFlat: true });
        expect(search('√(x+2√(x-1))+√(x-2√(x-1))-2')).toMatchObject({ isFlat: true });
    });

    it('hält eine Funktion, die nur fast null ist, nicht für null', () => {
        const everywhere = { from: -Infinity, to: Infinity };
        // Weit links sind beide Summanden 1 und 1, bis auf weniger als jede Rechengenauigkeit.
        const { zeros, isFlat, isComplete } = searchZeros(term('cosh(e^x)-tanh(x)-2'), everywhere);
        expect(write(zeros)).toBe('0.418862');
        expect([isFlat, isComplete]).toEqual([false, false]);
    });

    it('sieht ein Extremum dicht neben einem Rand', () => {
        // f fällt erst ab x = 1 + 1/(4·10²⁰) unter null, und dazwischen ist es positiv.
        const { zeros } = searchZeros(term('√(x-1)-10^10·(x²-1)'), { from: 0, to: 3 });
        expect(zeros.map(({ value }) => value)).toEqual([1, 1]);
        const steep = searchZeros(term('arccos(10^8+1-x)-x²+10^16'), { from: 0, to: 1e9 });
        expect(steep.isComplete).toBe(false);
    });

    it('löst g(u) = g(c), ohne g(c) auszurechnen', () => {
        const everywhere = { from: -Infinity, to: Infinity };
        for (const [source, expected] of [
            ['tanh(x³)-tanh(1000)', '10'],
            ['tanh(x³)+tanh(1000)', '−10'],
            ['cosh(x)-cosh(900)', '−900; 900'],
            ['erf(x+1)-erf(40)', '39'],
        ] as const) {
            const { zeros, isComplete } = searchZeros(term(source), everywhere);
            expect([write(zeros), isComplete], source).toEqual([expected, true]);
        }
    });

    it('verweigert unüberschaubar viele Nullstellen', () => {
        expect(() => zerosIn(term('sin(x)'), { from: 0, to: 1e4 })).toThrow(TooManyZeros);
        expect(() => zerosIn(term('sin(x)'), { from: 0, to: Infinity })).toThrow(TooManyZeros);
        expect(() => zerosIn(term('sin(377x)·x+1'), { from: -10, to: 10 })).toThrow(TooManyZeros);
        // Ohne Beweis gibt es aus einem unbeschränkten Bereich keine Liste, mit Beweis schon.
        const positive = { from: 0, to: Infinity };
        expect(() => zerosIn(term('tan(x)-x'), positive)).toThrow(TooManyZeros);
        expect(write(zerosIn(term('cos(x)-x'), positive))).toBe('0.739085');
    });
});

describe('singularPointsIn', () => {
    it.each([
        ['1/(x²-1)', '−1; 1'],
        ['ln(x)/(x-1)', '0; 1'],
        ['√(4-x²)', '−2; 2'],
        ['tan(x)', '−π/2; π/2'],
        ['arcsin(2x)', '−1/2; 1/2'],
        ['x^x', '0'],
        ['x²+sin(x)', ''],
        ['e^(1/x)', '0'],
        ['1/(x+sin(x))', '0'],
        ['1/(x³-√2·x)', '−2^(1/4); 0; 2^(1/4)'],
        ['1/(x^15-1)', '1'],
        ['1/(ln(x)-x/e)', '0; e'],
    ])('%s: %s', (source, expected) => {
        expect(write(singularPointsIn(term(source), { from: -3, to: 3 }))).toBe(expected);
    });

    it('nennt Knicke von Beträgen nur der Kurvendiskussion', () => {
        const interval = { from: -3, to: 3 };
        expect(write(searchSingularPoints(term('|x²-2|'), interval).zeros)).toBe('−√(2); √(2)');
        expect(singularPointsIn(term('|x²-2|'), interval)).toEqual([]);
    });
});

const listed = (zeros: readonly Zero[]): string =>
    zeros.map(({ value }) => value.toFixed(6)).join('; ');

describe('Stellen ohne bekannte Ziffern', () => {
    // Von cos(10^2000) weiß niemand mehr, als dass es zwischen −1 und 1 liegt.
    it.each([
        'x-cos(1E2000)',
        'sin(x)-cos(1E2000)',
        'x²-2-cos(1E2000)',
        'e^x-3-sin(e^5000)',
        'x³-x-cos(1E2000)',
        '1/(x-cos(1E2000))-1',
    ])('behauptet nicht, %s hätte keine Nullstelle', (source) => {
        for (const reach of [10, Infinity]) {
            const { zeros, isComplete, open } = searchZeros(term(source), {
                from: -reach,
                to: reach,
            });
            expect(zeros).toEqual([]);
            expect(isComplete).toBe(false);
            expect(open).not.toEqual([]);
        }
    });

    it('nennt die übrigen Nullstellen trotzdem', () => {
        const interval = { from: -10, to: 10 };
        const { zeros, isComplete } = searchZeros(term('(x-1)·(x-cos(1E2000))'), interval);
        expect(write(zeros)).toBe('1');
        expect(isComplete).toBe(false);
        expect(searchGaps(term('1/(x-cos(1E2000))'), interval).isComplete).toBe(false);
    });
});

describe('Suche auf einem Raster', () => {
    // Neben 0 bleibt von eˣ − x − 2 + cos x ≈ x³/6 in Gleitkomma nur Rauschen.
    it.each<[string, readonly number[]]>([
        ['(e^x-x-2+cos(x))*ln(x)+x^3', [0.002497374362118198]],
        ['(e^x-x-2+cos(x))*ln(x)-x^2/9', [1.3298755053176]],
    ])('hält bei %s Rundungsfehler nicht für Vorzeichenwechsel', (source, expected) => {
        const { zeros, isComplete } = searchZeros(term(source), { from: 0, to: 5 });
        expect(isComplete).toBe(false);
        expect(zeros.map(({ value }) => value.toFixed(12))).toEqual(
            expected.map((value) => value.toFixed(12)),
        );
    });

    // Der Arkustangens springt dort von −π/2 auf π/2.
    it('hält einen Sprung nicht für eine Nullstelle', () => {
        const source = 'arctan(1/((e^x-x-2+cos(x))*ln(x)-x^2/9))+x/100';
        expect(searchZeros(term(source), { from: 0, to: 5 }).zeros).toEqual([]);
    });
});

describe('vollständige Listen', () => {
    it.each([
        ['x·|x-3|-2', -9, 9, '1.000000; 2.000000; 3.561553'],
        ['x·|x-1|-1/8', -9, 9, '0.146447; 0.853553; 1.112372'],
        ['x·|x-4|-3', -9, 9, '1.000000; 3.000000; 4.645751'],
        ['x·√((x-3)²)-2', -9, 9, '1.000000; 2.000000; 3.561553'],
        ['x·|x-1|-3/16', -9, 9, '0.250000; 0.750000; 1.161438'],
        // Bei 3/2 berührt der Graph die Achse nur.
        ['x·|x-3|-9/4', -9, 9, '1.500000; 3.621320'],
        ['x·|x-3|-√2·(3-√2)', -9, 9, '1.414214; 1.585786; 3.619585'],
        ['|x-1|·|x-4|-1', -9, 9, '0.697224; 1.381966; 3.618034; 4.302776'],
        ['x²·|x-2|-1', -9, 9, '-0.618034; 1.000000; 1.618034; 2.205569'],
        ['e^x·|x+1|-1/8', -9, 9, '-2.453231; -1.652505; -0.738421'],
        ['sin(x)·|x-1|-1/16', 0, 3, '0.067041; 0.921535; 1.071203'],
        ['√(1-cos(x))-1/2', -3, 3, '-0.722734; 0.722734'],
    ])('%s auf [%d; %d] verliert an Knicken keine Nullstelle', (source, from, to, expected) => {
        const { zeros, isComplete } = searchZeros(term(source), { from, to });
        expect(listed(zeros)).toBe(expected);
        expect(isComplete).toBe(true);
    });

    it('löst x·|x − a| = c wie die Formel für jeden Abschnitt', async () => {
        const ratio = fc
            .tuple(fc.integer({ min: 1, max: 60 }), fc.constantFrom(1, 2, 3, 8, 16))
            .map(([n, d]) => ({ source: `${n}/${d}`, value: n / d }));
        await fc.assert(
            fc.property(ratio, ratio, (a, c) => {
                // Links vom Knick x·(a − x) = c, rechts davon x·(x − a) = c
                const inner = a.value ** 2 - 4 * c.value;
                const outer = (a.value + Math.sqrt(a.value ** 2 + 4 * c.value)) / 2;
                fc.pre(inner === 0 || Math.abs(inner) > 1e-9);
                const left =
                    inner < 0 ? [] : [-1, 1].map((sign) => (a.value + sign * Math.sqrt(inner)) / 2);
                const expected = [...new Set(left), outer];
                const search = searchZeros(term(`x·|x-${a.source}|-${c.source}`), {
                    from: -Infinity,
                    to: Infinity,
                });
                expect(search.isComplete).toBe(true);
                expect(search.zeros).toHaveLength(expected.length);
                for (const [index, value] of expected.entries()) {
                    expect(search.zeros[index]?.value).toBeCloseTo(value, 9);
                }
            }),
            { numRuns: 60 },
        );
    });

    it.each([
        // Ab 2⁵³ sieht man einer Gleitkommazahl nicht mehr an, ob sie gerade ist.
        ['x^(2^60+1)+sin(x)+1', '-1.000000'],
        ['x^(2^60+1)+sin(x)-1', '1.000000'],
        // Kleiner als jede Gleitkommazahl ist nicht null.
        ['e^x·10^(-400)+x-1000', '925.346889'],
        ['√x·10^(-330)+ln(x)', '1.000000'],
        // Schranken aus Gleitkommasummen lassen Berührpunkte verschwinden.
        ['√(1-e·x²)-1-x²', '0.000000'],
        ['√(1-e²·x²)-1-x²', '0.000000'],
        ['tanh(√(x-1)+1)-tanh(1)', '1.000000'],
        ['x^erf(1)', '0.000000'],
        ['(x-2)^erf(1)', '2.000000'],
    ])('%s: %s', (source, expected) => {
        const { zeros, isComplete } = searchZeros(term(source), { from: -Infinity, to: Infinity });
        expect(listed(zeros)).toBe(expected);
        expect(isComplete).toBe(true);
    });

    // Der höchste Koeffizient ist hier null, auch wenn man es ihm nicht ansieht.
    it.each([
        ['(ln(6)-ln(2)-ln(3))·x²+x-1', '1.000000'],
        ['(sin(1)·cos(1)-sin(2)/2)·x³+x²-4', '-2.000000; 2.000000'],
        ['(ln(6)-ln(2)-ln(3))·x³+(ln(10)-ln(2)-ln(5))·x²+2x-1', '0.500000'],
        ['(ln(6)-ln(2)-ln(3))·sin(x)²+sin(x)-1', '1.570796'],
    ])('%s verliert keine Lösung: %s', (source, expected) => {
        expect(listed(zerosIn(term(source), { from: -3, to: 3 }))).toBe(expected);
    });

    it.each([
        ['sin(x)-erf(1/2)', '0.547436; 2.594156; 6.830622'],
        ['cos(x)-Si(1)/2', '1.078057; 5.205129'],
        ['tan(x)-erf(1/2)', '0.479913; 3.621505; 6.763098'],
        ['√2+√11-√2·sin(x)-√11·sin(x)', '1.570796'],
        ['√2+√3+2^(1/3)-(√2+√3+2^(1/3))·sin(x)', '1.570796'],
    ])('%s auf [0; 7]: %s', (source, expected) => {
        const { zeros, isComplete } = searchZeros(term(source), { from: 0, to: 7 });
        expect(listed(zeros)).toBe(expected);
        expect(isComplete).toBe(true);
    });

    it.each([
        ['x·Ei(1/10)-e^x', 'Ei', 0.1, -0.409255260437126],
        ['x·Ei(-1)-e^x', 'Ei', -1, -1.27443164690707],
        ['x·Ci(4)-e^x', 'Ci', 4, -1.7405518745955],
        ['x·Ci(1/2)-e^x', 'Ci', 0.5, -1.39458711143441],
    ])('rechnet auch mit negativen Integralfunktionen: %s', (source, name, argument, expected) => {
        const { zeros } = searchZeros(term(source), { from: -Infinity, to: Infinity });
        const [zero] = zeros;
        // Unabhängig: x·c = eˣ nach Newton mit c aus dem Orakel
        const constant = toDouble(FUNCTIONS[name]?.(fromDouble(argument)) ?? NOTHING);
        let x = expected;
        for (let step = 0; step < 4; step += 1) {
            x -= (x * constant - Math.exp(x)) / (constant - Math.exp(x));
        }
        expect(zeros).toHaveLength(1);
        expect(zero?.value).toBeCloseTo(x, 12);
    });

    it.each([
        ['x^(1/200!)-2', -Infinity, Infinity],
        ['x^(10^(-400))-1/2', -Infinity, Infinity],
        ['√x^(10^(-400))-1/2', -Infinity, Infinity],
        ['((x+746)²+10·(x+746)+11)/10^17-10^308·e^x', -747, -745],
    ])('verspricht für %s keine leere Liste', (source, from, to) => {
        expect(searchZeros(term(source), { from, to }).isComplete).toBe(false);
    });

    // Ganzzahlig gerechnet: π mit 400 Stellen nach Machin
    const SCALE = 10n ** 400n;
    const arctanOfInverse = (n: bigint): bigint => {
        let [term, total] = [SCALE / n, 0n];
        for (let k = 1n; term !== 0n; k += 2n) {
            total += k % 4n === 1n ? term / k : -term / k;
            term /= n * n;
        }
        return total;
    };
    const PI_SCALED = 4n * (4n * arctanOfInverse(5n) - arctanOfInverse(239n));
    /** Nullstellen von sin(x − n) in [0; 4] */
    const zerosOfFarSine = (n: bigint): number[] => {
        const offset = n * SCALE;
        return [-1n, 0n, 1n, 2n]
            .map((step) => (-offset / PI_SCALED + step) * PI_SCALED + offset)
            .filter((x) => x >= 0n && x <= 4n * SCALE)
            .map((x) => Number((x * 10n ** 20n) / SCALE) / 1e20);
    };
    const findFarZeros = (exponent: number): void => {
        const expected = zerosOfFarSine(10n ** BigInt(exponent));
        const start = spentSteps();
        const { zeros, isComplete } = searchZeros(term(`sin(x-10^${exponent})`), {
            from: 0,
            to: 4,
        });
        expect(spentSteps() - start).toBeLessThan(60_000);
        expect(isComplete).toBe(true);
        expect(zeros).toHaveLength(expected.length);
        for (const [index, { value }] of zeros.entries()) {
            expect(value).toBeCloseTo(expected[index] ?? NaN, 13);
        }
    };

    it('findet die Nullstellen einer weit verschobenen Schwingung ohne Umwege', () => {
        for (const exponent of [3, 9, 12, 13, 14, 15, 16, 17, 20, 40, 100, 300]) {
            findFarZeros(exponent);
        }
    });

    it('findet sie in jeder Entfernung', async () => {
        await fc.assert(fc.property(fc.integer({ min: 1, max: 350 }), findFarZeros), {
            numRuns: 40,
        });
    });

    // Der Winkel ändert sich um 4, 8 und 5·√2, also um wenig mehr als ein, zwei und zwei halbe Perioden.
    it.each([
        ['cos(x²-10^16)', 0, 2, 1],
        ['sin(10^16-x)', -4, 4, 2],
        ['tan(√2·x+10^18)', 0, 5, 2],
    ])('findet alle Nullstellen von %s zwischen %s und %s', (source, from, to, least) => {
        const { zeros, isComplete } = searchZeros(term(source), { from, to });
        expect(isComplete).toBe(true);
        expect([least, least + 1]).toContain(zeros.length);
        for (const { exact } of zeros) expect(exact).not.toBeNull();
    });

    it('verspricht nichts, wenn der Winkel zu groß ist, um seine Periode zu kennen', () => {
        const interval = { from: 0, to: 4 };
        const start = spentSteps();
        expect(searchZeros(term('sin(x-10^3000)'), interval).isComplete).toBe(false);
        expect(searchGaps(term('1/sin(x-10^3000)'), interval).isComplete).toBe(false);
        expect(spentSteps() - start).toBeLessThan(200_000);
    });

    it.each(['1/sin(x²·e^900)', '1/cos(x²-10^309)', '1/sin(e^(x²+800))', '1/sin(x-10^309)'])(
        'hält %s nicht für lückenlos, nur weil der Winkel keine Gleitkommazahl ist',
        (source) => {
            const { zeros, isComplete } = searchGaps(term(source), { from: 1, to: 4 });
            expect(!isComplete || zeros.length > 0).toBe(true);
        },
    );

    it('sucht auch bis zur größten Gleitkommazahl', () => {
        const interval = { from: 0, to: Number.MAX_VALUE };
        const { zeros, isComplete } = searchZeros(term('sin(x/10^308)'), interval);
        expect([zeros.map(({ value }) => value), isComplete]).toEqual([[0], true]);
        const { zeros: angles } = searchZeros(term('cos(x/10^308)'), interval);
        expect(angles.map(({ value }) => value / 1e308)).toEqual([expect.closeTo(Math.PI / 2)]);
    });

    it('findet Nullstellen jenseits der Gleitkommazahlen', () => {
        const { zeros } = searchZeros(term('1/x-10^330-x'), { from: -Infinity, to: Infinity });
        expect(zeros.map(({ value }) => value)).toEqual([-Infinity, 0]);
        expect(zeros.every(({ exact }) => exact !== null)).toBe(true);
    });
});
