import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    discuss,
    intersect,
    searchIntersections,
    type Discussion,
} from '../../../src/core/curve/discussion.ts';
import { spentSteps } from '../../../src/core/budget.ts';
import { createPlotFunction, type PlotFunction } from '../../../src/core/curve/plot-function.ts';
import {
    reportDiscussion,
    reportIntersections,
    rowToText,
} from '../../../src/core/curve/report.ts';
import {
    add,
    divide,
    parseRational,
    rational,
    type Rational,
} from '../../../src/core/exact/rational.ts';

const examine = (source: string, from = -10, to = 10): Discussion =>
    discuss(createPlotFunction(source), { from, to });

/** Alle Zeilen des Berichts als Text, leere Abschnitte mit ihrer Aussage */
const linesOf = (source: string, from?: number, to?: number): string[] =>
    reportDiscussion(examine(source, from, to)).flatMap(({ title, rows, empty }) =>
        rows.length === 0 ? [`${title}: ${empty}`] : rows.map(rowToText),
    );

const linesWith = (label: string, source: string, from?: number, to?: number): string[] =>
    linesOf(source, from, to).filter((line) => line.startsWith(label));

describe('Größenordnung der Werte', () => {
    it.each<[string, number, number, readonly string[]]>([
        ['e^(-x)', 0, 100, ['fällt: (0; 100)']],
        ['e^(-5x²)', -10, 10, ['steigt: (−10; 0)', 'fällt: (0; 10)']],
        ['e^(-100x²)', -10, 10, ['steigt: (−10; 0)', 'fällt: (0; 10)']],
        ['e^(-x²)', 5, 10, ['fällt: (5; 10)']],
        ['1/x', 1, 1_000_000, ['fällt: (1; 1000000)']],
        ['1/x⁴', 100, 1000, ['fällt: (100; 1000)']],
        ['x/10^10', -10, 10, ['steigt: (−10; 10)']],
        ['6,67E-11·x²', -10, 10, ['fällt: (−10; 0)', 'steigt: (0; 10)']],
        ['6.67E-11/x²', -10, 10, ['steigt: (−10; 0)', 'fällt: (0; 10)']],
        ['x²·1E-12', -10, 10, ['fällt: (−10; 0)', 'steigt: (0; 10)']],
        ['x^20', -0.3, 0.3, ['fällt: (−3/10; 0) = (−0.3; 0)', 'steigt: (0; 3/10) = (0; 0.3)']],
        ['1E-300·x', -1, 1, ['steigt: (−1; 1)']],
        ['max(1E-30·x; 0)', -10, 10, ['ist konstant: (−10; 0)', 'steigt: (0; 10)']],
    ])('ist %s auf [%d; %d] nicht konstant und nicht null', (source, from, to, expected) => {
        const lines = linesOf(source, from, to);
        const courses = lines.filter((line) => /^(steigt|fällt|ist konstant):/.test(line));
        expect(courses).toEqual(expected);
        const isZeroSomewhere = expected.some((line) => line.startsWith('ist konstant'));
        expect(lines.some((line) => line.startsWith('Überall null'))).toBe(isZeroSomewhere);
    });

    it.each([
        ['sin(x)²+cos(x)²', '(−10; 10)'],
        ['10^(-10)', '(−10; 10)'],
        ['|x-1|+|x+1|', '(−1; 1)'],
        ['max(x;0)-x/2-|x|/2', '(−10; 10)'],
    ])('bleibt %s konstant auf %s', (source, section) => {
        expect(linesWith('ist konstant', source)).toEqual([`ist konstant: ${section}`]);
    });

    it('findet Extrema gedämpfter und winziger Schwingungen', () => {
        const damped = examine('e^(-x)·sin(x)', 0, 30);
        expect(damped.zeroRanges).toEqual([]);
        expect(damped.extrema).toHaveLength(10);
        const tiny = examine('1E-10·sin(x)');
        expect(tiny.extrema).toHaveLength(6);
        expect(tiny.zeros).toHaveLength(7);
        expect(linesWith('Werte', '1E-10·sin(x)')).toEqual([
            'Werte im Intervall: [−1/10000000000; 1/10000000000] = [−1·10^(−10); 1·10^(−10)]',
        ]);
        expect(linesWith('Hochpunkt', 'e^(-100x²)')).toEqual([
            'Hochpunkt: H(0 | 1) (absolutes Maximum im Intervall)',
        ]);
    });

    it('nennt Grenzwerte und Vielfachheiten auch bei winzigen Faktoren', () => {
        expect(linesOf('x/10^10')).toContain('x → ∞: f(x) → ∞');
        expect(examine('x^20', -0.3, 0.3).zeros[0]?.multiplicity).toBe(20);
    });

    it('erkennt den Verlauf jeder Potenz mit beliebigem Faktor', async () => {
        await fc.assert(
            fc.property(
                fc.integer({ min: -250, max: 250 }),
                fc.integer({ min: 1, max: 9 }),
                (size, degree) => {
                    const { trends, zeros } = examine(`1E${size}·x^${degree}`, -4, 5);
                    const isOdd = degree % 2 === 1;
                    expect(trends.map(({ direction }) => direction)).toEqual(
                        isOdd ? ['rising'] : ['falling', 'rising'],
                    );
                    expect(zeros.map(({ multiplicity }) => multiplicity)).toEqual([degree]);
                },
            ),
            { numRuns: 40 },
        );
    });
});

describe('Nullstellen an Rändern und Knicken', () => {
    it.each<[string, number, number, readonly string[]]>([
        ['√(2-x²)', -3, 3, ['−√(2)', '√(2)']],
        ['√(5-x²)', -3, 3, ['−√(5)', '√(5)']],
        ['acos(x²-1)', -3, 3, ['−√(2)', '√(2)']],
        ['√(sin(x))', -10, 10, ['−3·π', '−2·π', '−π', '0', 'π', '2·π', '3·π']],
    ])('%s auf [%d; %d] endet dort auf der x-Achse', (source, from, to, expected) => {
        const lines = linesWith('Nullstelle', source, from, to);
        expect(lines).toHaveLength(expected.length);
        for (const [index, x] of expected.entries()) {
            expect(lines[index]).toContain(`(${x} | 0)`);
            expect(lines[index]).toContain('(der Graph endet hier auf der x-Achse)');
        }
    });

    it.each<[string, number, number, number]>([
        ['|sin(x)|', -4, 4, 3],
        ['|x²-2|', -3, 3, 2],
        ['|x²-x-1|', -3, 3, 2],
        ['|x³-20x+1|', -6, 6, 3],
        ['|x·sin(x)|', 0, 5, 2],
    ])('%s auf [%d; %d] berührt die Achse nur', (source, from, to, count) => {
        const { zeros, extrema, singularities } = examine(source, from, to);
        expect(zeros).toHaveLength(count);
        expect(zeros.every(({ multiplicity }) => multiplicity === null)).toBe(true);
        expect(zeros.every(({ contact }) => contact === 'touches')).toBe(true);
        expect(extrema.filter(({ y }) => y.value === 0).every(({ isGlobal }) => isGlobal)).toBe(
            true,
        );
        expect(singularities).toEqual([]);
    });

    it.each<[string, number, number, string, string]>([
        ['√(1-arsinh(x))', -3, 3, '(e^2 − 1)/(2·e) | 0) ≈ (1.1752 | 0)', '≈ [0; 1.67882]'],
        [
            '√(2-arsinh(x))',
            0,
            5,
            '(e^4 − 1)/(2·e^2) | 0) ≈ (3.62686 | 0)',
            '[0; √(2)] ≈ [0; 1.41421]',
        ],
        [
            'arccos(arsinh(x))',
            -3,
            3,
            '(e^2 − 1)/(2·e) | 0) ≈ (1.1752 | 0)',
            '[0; π] ≈ [0; 3.14159]',
        ],
        [
            'arccos(arctan((x-1)³))',
            1,
            4,
            'tan(1)^(1/3) + 1 | 0) ≈ (2.15914 | 0)',
            '[0; π/2] ≈ [0; 1.5708]',
        ],
    ])('lässt %s genau auf der x-Achse enden', (source, from, to, place, range) => {
        // Auch ein exakter Radikand ist dort oft nur bis auf Rundung null.
        expect(linesWith('Nullstelle', source, from, to)).toEqual([
            `Nullstelle: N(${place} (der Graph endet hier auf der x-Achse)`,
        ]);
        expect(linesWith('Werte', source, from, to)).toEqual([`Werte im Intervall: ${range}`]);
    });

    it('unterscheidet Vorzeichenwechsel, Vielfachheit und einzelne Punkte', () => {
        const contactOf = (source: string, from: number, to: number) =>
            examine(source, from, to).zeros.map(({ contact, multiplicity }) => [
                contact,
                multiplicity,
            ]);
        // Bei π verhält sich die Funktion wie 2u·|u|.
        expect(contactOf('sin(2x)·|tan(x)|', 3, 4)).toEqual([['crosses', null]]);
        expect(contactOf('(x-1)³·√(x+5)', 0, 3)).toEqual([['crosses', 3]]);
        expect(contactOf('(x^5-x-1)²', 0, 3)).toEqual([['touches', 2]]);
        expect(contactOf('√(sin(x)-1)', 0, 3)).toEqual([['alone', null]]);
        expect(contactOf('x mod 2', 1, 3)).toEqual([['jumps', null]]);
        expect(contactOf('x mod 2', 0, 1)).toEqual([['jumps', null]]);
        expect(contactOf('sign(√(-x))', -1, 1)).toEqual([['jumps', null]]);
        expect(contactOf('max(√x;-1)', -1, 1)).toEqual([['ends', null]]);
        expect(linesWith('Einzelner', '√(sin(x)-1)', 0, 3)).toEqual([
            'Einzelner Punkt: x = π/2 ≈ 1.5708: dort selbst 0',
        ]);
    });

    it('nennt auch einzelne Nullstellen zwischen konstanten Abschnitten', () => {
        const zerosOf = (source: string, from: number, to: number): number[] =>
            examine(source, from, to).zeros.map(({ x }) => Number(x.value.toFixed(10)));
        expect(zerosOf('sign(x²-2)', -3, 3)).toEqual([-1.4142135624, 1.4142135624]);
        expect(zerosOf('floor(x)+floor(-x)', 0.5, 3.5)).toEqual([1, 2, 3]);
        expect(zerosOf('5 mod x', 4, 6)).toEqual([5]);
        // Rechts von −13π ist e^x fast so klein wie der Rundungsfehler von sin x.
        expect(zerosOf('min(e^x;sin(x))', -42, -40)).toEqual([-40.8407044967]);
        // Der Rand gehört zum Abschnitt, auf dem alles null ist.
        expect(zerosOf('floor(x)', -2, 3)).toEqual([]);
    });

    it('nennt einen Knick nur, wo es keine waagerechte Tangente gibt', () => {
        const isKink = (source: string): boolean | undefined =>
            examine(source, -3, 3).extrema.find(({ x }) => Math.abs(x.value) < 1e-6)?.isKink;
        const smooth = [
            ...['|x|^π', '|x|^(3/2)', 'max(|x|^(3/2);-1)', 'max(x²;-1)'],
            ...['max(√(x²+0.000000000001);-1)', 'max(|x|^1.1;-1)'],
        ];
        for (const source of smooth) {
            expect(isKink(source), source).toBe(false);
        }
        expect(isKink('min(-x;x)·∛(x²)')).toBe(false);
        const kinked = [
            '|x|',
            '√|x|',
            '-|sin(x)|',
            'max(x;-x)',
            'acos(x²-1)',
            'max(√|x|;5x²)',
            '√|min(x;e^x)|',
        ];
        for (const source of kinked) {
            expect(isKink(source), source).toBe(true);
        }
        const roots = examine('|x³-20x+1|', -6, 6).extrema.filter(({ y }) => y.value === 0);
        expect(roots.map(({ isKink: own }) => own)).toEqual([true, true, true]);
    });

    it('findet Wendepunkte auch, wo die zweite Ableitung springt', () => {
        expect(linesWith('Sattelpunkt', 'x·|x|')).toEqual([
            'Sattelpunkt: S(0 | 0) (waagerechte Tangente)',
        ]);
        expect(examine('|x|', -3, 3).inflections).toEqual([]);
    });

    it('trennt dicht beieinander liegende Stellen', () => {
        // Neben 0 liegen zwei Wendestellen näher, als eine erratene Stelle ungenau sein darf.
        const { inflections } = examine('x²·sin(x)·(x-0.000001)³', -1, 1);
        expect(inflections.map(({ x }) => Number(x.value.toPrecision(4)))).toEqual([
            0, 2.764e-7, 7.236e-7, 0.000001,
        ]);
    });

    it('übersteht ein Intervall dicht neben null', () => {
        const { trends, zeros } = examine('√|x|-sin(e^x)', 0.000001, 0.000003);
        expect(trends.map(({ direction }) => direction)).toEqual(['rising']);
        expect(zeros).toEqual([]);
    });

    it('verliert keine Stelle, an der beide Summanden verschwinden', () => {
        expect(examine('e^x·ln(sin(x))+cos(x)/sin(x)', 0.5, 3).zeros).toHaveLength(1);
        const { extrema } = examine('ln(sin(x))·e^(e^x)', 0, 5);
        expect(extrema.map(({ x, kind }) => [Number(x.value.toFixed(6)), kind])).toEqual([
            [1.570796, 'maximum'],
        ]);
    });
});

describe('Wertebereich', () => {
    it.each<[string, number, number, string]>([
        [
            '(x²+1)/(x-1)',
            -10,
            10,
            '(−∞; 2 − 2·√(2)] ∪ [2·√(2) + 2; ∞) ≈ (−∞; −0.828427] ∪ [4.82843; ∞)',
        ],
        ['1/x', -10, 10, '(−∞; −1/10] ∪ [1/10; ∞) = (−∞; −0.1] ∪ [0.1; ∞)'],
        ['1/sin(x)', -10, 10, '(−∞; −1] ∪ [1; ∞)'],
        ['1/ln(x)', -10, 10, '(−∞; 0) ∪ [1/ln(10); ∞) ≈ (−∞; 0) ∪ [0.434294; ∞)'],
        ['|x|/x', -10, 10, '{−1; 1}'],
        ['|x²-1|/(x²-1)', -10, 10, '{−1; 1}'],
        ['(x²-1)/(x-1)', 0, 3, '[1; 2) ∪ (2; 4]'],
        ['e^(-5x²)', -10, 10, '[1/e^500; 1] ≈ [7.12458·10^(−218); 1]'],
        ['ln(2x+e^x)', -5, 8, '(−∞; ln(e^8 + 16)] ≈ (−∞; 8.00535]'],
        ['ln(x³-x-1)', -3, 3, '(−∞; ln(23)] ≈ (−∞; 3.13549]'],
        ['√(x³-x-1)', -3, 3, '[0; √(23)] ≈ [0; 4.79583]'],
        ['∛(1/x)', -8, 8, '(−∞; −0.5] ∪ [0.5; ∞)'],
        ['floor(x²)', -2, 2, '{0; 1; 2; 3; 4}'],
        ['floor(cos(x))', -10, 10, '{−1; 0; 1}'],
        ['floor(sin(x))', -10, 10, '{−1; 0; 1}'],
        ['floor(x)', -10, 10, '[−10; 10], darin nur 21 einzelne Werte'],
        ['max(x²+0;1)-1/3', -1, 1, '≈ {0.666667}'],
        ['x mod 2', -10, 10, '[0; 2)'],
        ['sign(x)²', -10, 10, '{0; 1}'],
        ['5', -10, 10, '{5}'],
        ['x²-9/4', -1, 2.5, '[−9/4; 4] = [−2.25; 4]'],
        // (1 + 1/x)ˣ ist am Rand als Bruch zu lang und bleibt als Potenz stehen.
        ['1/(1+1/x)^x', 1, 10_000, '[(10000/10001)^10000; 1/2] ≈ [0.367898; 0.5]'],
        ['√((1+1/x)^x-2)', 1, 10_000, '≈ [0; 0.847435]'],
        // erf(50) und erf(100) unterscheiden sich erst nach über 1000 Stellen.
        ['erf(x)', 50, 100, '≈ {1}'],
        ['-tanh(x)', 5000, 10_000, '≈ {−1}'],
        ['-erf(x+50)·x·(x-50)/(x·(x-50))', 0, 50, '(−erf(100); −erf(50)) ≈ (−1; −1)'],
        // 20·(1 − erf(20)) nach dem Kettenbruch für erfc, mit 60 Stellen gerechnet
        ['(1-erf(x))·max(x;1)', 0, 20, '≈ [1.07917·10^(−174); 1]'],
        ['1/((1+1/x)^x-2)', 1, 10_000, '≈ [1.39247; ∞)'],
        // Vor der Lücke bei 0 kommt f nicht zur Ruhe; außen zählt nur, was sicher vorkommt.
        [
            '(7x+1)·sin(1/x)',
            -3,
            8,
            'mindestens ≈ [−0.944984; 20·sin(1/3)] ∪ [57·sin(1/8); 7.17471] ≈ [−0.944984; 6.54389] ∪ [7.10646; 7.17471]',
        ],
        [
            '(x+1)·sin(1/x)',
            -3,
            8,
            'mindestens ≈ [−0.99214; 0.991942] ∪ [9·sin(1/8); 1.23702] ≈ [−0.99214; 0.991942] ∪ [1.12207; 1.23702]',
        ],
        [
            '(2x+1)·sin(1/x)',
            -3,
            3,
            'mindestens ≈ [−0.984281; 5·sin(1/3)] ∪ [7·sin(1/3); 2.47348] ≈ [−0.984281; 1.63597] ∪ [2.29036; 2.47348]',
        ],
    ])('%s auf [%d; %d] nimmt genau %s an', (source, from, to, expected) => {
        expect(linesWith('Werte', source, from, to)).toEqual([`Werte im Intervall: ${expected}`]);
    });

    it('hat nie einen Teil, dessen Anfang über seinem Ende liegt', () => {
        const slopes = [-7, -2, 0.5, 1, 3, 9];
        const wild = ['sin(1/x)', 'cos(1/x)', 'sin(1/x)/x', 'sin(ln(|x|))'];
        for (const source of wild.flatMap((f) => slopes.map((a) => `(${a}x+1)*${f}`))) {
            for (const { low, high } of examine(source, -3, 8).range?.parts ?? []) {
                const [a, b] = [low.value?.value ?? -Infinity, high.value?.value ?? Infinity];
                expect(a, source).toBeLessThanOrEqual(b);
            }
        }
    });

    it('schließt nichts, was es nicht kennt', () => {
        const lines = linesOf('sin(1/x)');
        expect(lines[0]).toMatch(/^Unvollständig: /);
        expect(linesWith('Werte', 'max(sin(ln(x));-2)', 0, 5)[0]).toMatch(/: mindestens /);
        expect(linesWith('Lücken', 'ln(x)', -5, -1)).toEqual([
            'Lücken, Pole und Sprünge: Im Intervall nirgends definiert.',
        ]);
        expect(linesOf('1/(sin(x)²+cos(x)²-1)')).toContain(
            'Werte im Intervall: leer: im Intervall nirgends definiert',
        );
    });

    it('kennt den Rand auch an nur gerundet bekannten Stellen', () => {
        expect(linesWith('Polstelle', 'ln(2x+e^x)', -5, 8)).toEqual([
            'Polstelle: x ≈ −0.351734: links nicht definiert, rechts −∞',
        ]);
        expect(linesWith('Rand', '√(x³-x-1)', -3, 3)).toEqual([
            'Rand des Definitionsbereichs: x ≈ 1.32472: links nicht definiert, rechts 0',
        ]);
        expect(linesWith('Sprungstelle', 'arctan(1/(x³-x-1))', 1, 2)).toEqual([
            'Sprungstelle: x ≈ 1.32472: links −π/2, rechts π/2',
        ]);
        expect(linesWith('Lücken', '∛(x)')).toEqual([
            'Lücken, Pole und Sprünge: Keine Unstetigkeit gefunden (numerisch gesucht).',
        ]);
    });
});

describe('Eigenschaften der eingegebenen Funktion', () => {
    const NONE = 'keine zur y-Achse oder zum Ursprung';
    const ODD = 'punktsymmetrisch zum Ursprung';
    const EVEN = 'achsensymmetrisch zur y-Achse';
    it.each([
        ['asinh(x)', ODD],
        ['atanh(x)', ODD],
        ['ln((1+x)/(1-x))', ODD],
        ['ln(√(x²+1)-x)', ODD],
        ['atan(e^x)-π/4', ODD],
        ['ln(e^x+1)-x/2', EVEN],
        ['x·ln(x+√(x²+1))', `vermutlich ${EVEN} (numerisch geprüft)`],
        ['x³+1', NONE],
        ['x³+1E-30', NONE],
        ['√|x|-x·(x-1E-12)', NONE],
        ['ln(sin(x))', NONE],
        ['1/(sin(x)²+cos(x)²-1)', 'nicht bestimmbar'],
    ])('%s: Symmetrie %s', (source, expected) => {
        expect(linesWith('Symmetrie', source)).toEqual([`Symmetrie: ${expected}`]);
    });

    it.each<[string, string, string, readonly string[]]>([
        ['√(x)²', 'nicht definiert', 'f(x) → ∞', []],
        ['e^(ln(x))', 'nicht definiert', 'f(x) → ∞', []],
        ['1/x+√(x)-√(x)', 'nicht definiert', 'f(x) → 0', ['y = 0 für x → ∞']],
        ['x^x/e^(x·ln(x))', 'nicht definiert', 'f(x) → 1', []],
        ['sin(asin(x))/(6-x)', 'nicht definiert', 'nicht definiert', []],
        ['acos(x²-1)', 'nicht definiert', 'nicht definiert', []],
        ['x·ln(1/x)', 'nicht definiert', 'f(x) → −∞', []],
        ['1/x', 'f(x) → 0', 'f(x) → 0', ['y = 0']],
    ])('%s beachtet weit draußen den Definitionsbereich', (source, left, right, asymptotes) => {
        const lines = linesOf(source);
        expect(lines).toContain(`x → −∞: ${left}`);
        expect(lines).toContain(`x → ∞: ${right}`);
        const found = lines.filter((line) => line.startsWith('Asymptote'));
        expect(found).toEqual(asymptotes.map((asymptote) => `Asymptote: ${asymptote}`));
    });

    it('nennt eine Periode nur, wenn sich auch der Definitionsbereich wiederholt', () => {
        expect(examine('sin(e^(ln(x)))').period).toBeNull();
        expect(examine('sin(x)·x/x').period).toBeNull();
        expect(examine('sin(x)/cos(x)').period).not.toBeNull();
    });

    it.each(['ln(sin(x))', 'ln(cos(x))', 'ln(tan(x))', 'ln(3·sin(x))', 'log(sin(x))', 'sin(x)^x'])(
        'untersucht %s, ohne zu scheitern',
        (source) => {
            expect(examine(source).singularities.length).toBeGreaterThan(5);
        },
    );

    it.each(['arcsin(x²+1)', '1/ln(sin(x))', 'tan(2x)-ln(x)/(2x)', 'ln(x·cos(x))'])(
        'wirft auch bei %s keinen Fehler',
        (source) => {
            expect(linesOf(source).length).toBeGreaterThan(5);
        },
    );

    it('untersucht auch 190 Pole einzeln und mit vertretbarem Aufwand', () => {
        const before = spentSteps();
        const { singularities, zeros } = examine('tan(x)', -300, 300);
        expect(singularities).toHaveLength(190);
        expect(zeros).toHaveLength(191);
        // Gezählte Schritte statt Sekunden: Jeder Pol darf nur wenig kosten.
        expect(spentSteps() - before).toBeLessThan(2000 * 190);
    });
});

describe('Suche auf dem Raster', () => {
    it.each<[string, number, number]>([
        ['max(sin(x);0)', -10, 10],
        ['max(sin(x);cos(x))', -10, 10],
        ['min(sin(x);1/2)', -10, 10],
        ['max(ln(x)+5;-1)', 1, 3],
        ['max(1000x;0)', -10, 10],
        ['min(100(x-3);0)', -10, 10],
        ['∛(x²-2)', -3, 3],
        ['max(x+(1E-12-x);0)', -20, 20],
        ['max(x;x+1)/(x²+x+1)', -10, 10],
        ['min(e^x·sin(x);|x|)', 35, 45],
    ])('meldet für das stetige %s auf [%d; %d] keinen Sprung', (source, from, to) => {
        expect(examine(source, from, to).singularities).toEqual([]);
    });

    it('legt Knicke genau fest', () => {
        const kinks = examine('max(sin(x);cos(x))', 0, 5).extrema.filter(({ isKink }) => isKink);
        expect(kinks.map(({ x }) => x.value)).toEqual([Math.PI / 4, (5 * Math.PI) / 4]);
        const [first] = examine('max(ln(x);-1)', 0, 3).trends;
        expect(first?.to.value).toBeCloseTo(1 / Math.E, 12);
    });

    it.each<[string, number, number]>([
        ['x mod 2', -10, 10],
        ['x mod 2', 0, 10],
        ['x mod 3', -9, 9],
        ['x-floor(x)', -10, 10],
        ['27x³+(e^x mod 0.5)', -3, 3],
        ['x+floor(x)/1000', -3, 3],
    ])('%s steigt auf [%d; %d] zwischen allen Sprüngen', (source, from, to) => {
        const { trends, extrema } = examine(source, from, to);
        expect(new Set(trends.map(({ direction }) => direction))).toEqual(new Set(['rising']));
        // Tiefpunkte gibt es nur dort, wo f springt.
        expect(extrema.every(({ isJump, x }) => isJump && x.value > from)).toBe(true);
    });

    it('findet Sprünge, die im Verlauf untergehen', () => {
        const jumps = examine('x+floor(x)/1000', 0.5, 3.5).singularities;
        expect(jumps.map(({ x, kind }) => [x.value, kind])).toEqual([
            [1, 'jump'],
            [2, 'jump'],
            [3, 'jump'],
        ]);
        expect(linesWith('Sprungstelle', 'floor(cos(x))', -1, 1)).toEqual([
            'Sprungstelle: x = 0: links 0, rechts 0, dort selbst 1',
        ]);
    });

    it('legt Sprünge dorthin, wo die genaue Rechnung springt', () => {
        // In Gleitkomma verschiebt x − 10⁶ jeden Sprung um bis zu 6·10⁻¹¹.
        const { singularities, zeros, trends } = examine('((x-1000000) mod 2)+sin(x)');
        expect(singularities.map(({ x, kind }) => [x.value, kind])).toEqual(
            [-10, -8, -6, -4, -2, 0, 2, 4, 6, 8, 10].map((x) => [x, 'jump']),
        );
        expect(zeros.map(({ x }) => Number(x.value.toFixed(5)))).toEqual([
            -7.20394, -1.10606, 0, 4.96761, 6.14136,
        ]);
        expect(trends).toHaveLength(10);
        expect(linesWith('Sprungstelle', '1000000000·(e^x mod 0.5)', -0.01, 0.02)).toEqual([
            'Sprungstelle: x = 0: links 500000000, rechts 0',
        ]);
    });

    it('findet Sprünge an den Stellen, an denen u in floor(u) ganzzahlig ist', () => {
        const placesOf = (source: string, from: number, to: number): number[] =>
            examine(source, from, to).singularities.map(({ x }) => x.value);
        expect(placesOf('floor(x)', -2, 2)).toEqual([-2, -1, 0, 1, 2]);
        expect(placesOf('floor(100·floor(x))', 0.5, 2.5)).toEqual([1, 2]);
        expect(placesOf('round(x)', -1, 1)).toEqual([-0.5, 0.5]);
        // Neben dem steilen Verlauf von x sind Stufen der Höhe 1/1000 kaum zu sehen.
        expect(placesOf('floor(1000x²)/1000+x', 1, 1.05)).toHaveLength(103);
        expect(placesOf('x·sign(x)', -1, 1)).toEqual([]);
        // Zwischen benachbarten Zahlen liegen hier schon viele Stufen.
        expect(examine('floor((x-7)·x²)', 1_000_000, 1_000_010).isIncomplete).toBe(true);
        expect(examine('ceil((x-1E-12)/x)', 0, 5).isIncomplete).toBe(true);
        expect(examine('floor(1E300·x)', 0, 5).isIncomplete).toBe(true);
        // Von unendlich vielen Stufen bleiben hier nur drei übrig.
        expect(placesOf('min(floor(1/x);3)', 0.1, 5).filter((x) => x > 0.2)).toHaveLength(3);
        expect(examine('min(floor(1/x);3)', 0, 5).isIncomplete).toBe(false);
        // Vor einem Pol oder einem Logarithmus werden es unendlich viele.
        for (const source of ['ln(x-0.1) mod 2', 'tan(x) mod 2', 'floor(ln|x|)']) {
            expect(examine(source, -100, 100).isIncomplete, source).toBe(true);
        }
    });

    it('behauptet neben einer Stelle, vor der f immer schneller schwingt, keinen Verlauf', () => {
        const f = (x: number): number => Math.cos(x / (x - 2));
        const { trends, singularities } = examine('max(cos(x/(x-2));-1)', -1, 7.3);
        expect(singularities.map(({ x, kind }) => [x.value, kind])).toEqual([[2, 'unknown']]);
        expect(trends.length).toBeGreaterThan(20);
        for (const { from, to, direction } of trends) {
            const width = to.value - from.value;
            const values = Array.from({ length: 200 }, (_, index) =>
                f(from.value + ((index + 0.5) / 200) * width),
            );
            const sign = direction === 'rising' ? 1 : -1;
            const isMonotone = values
                .slice(1)
                .every((y, index) => sign * (y - (values[index] ?? y)) > -1e-6);
            expect(isMonotone, `${direction} (${from.value}; ${to.value})`).toBe(true);
        }
    });

    it('verschweigt kein Schwingen, das im Rundungsfehler großer Werte untergeht', () => {
        const { isIncomplete, zeros } = examine('min(√(e^x); cos(e^x))', -100, 100);
        expect(isIncomplete).toBe(true);
        expect(zeros).toEqual([]);
        expect(examine('min(√(e^x); cos(e^x))', -3, 3).zeros).toHaveLength(6);
    });

    it('findet einzelne Werte in jedem Abschnitt', () => {
        // Wo sin x = 1 ist, fällt sin x mod ½ an genau einer Stelle auf null.
        const { zeros, singularities } = examine('(sin(x) mod 0.5)·(0.3+x)', -5, 5);
        for (const place of [(-3 * Math.PI) / 2, Math.PI / 2]) {
            const own = singularities.find(({ x }) => x.value === place);
            expect(own?.kind).toBe('jump');
            expect(own?.below.type).toBe('finite');
            expect(own?.own?.value).toBe(0);
            expect(zeros.some(({ x }) => x.value === place)).toBe(true);
        }
        // Neben −π/2 und 3π/2 ist sin x in Gleitkomma auf einem ganzen Abschnitt −1.
        const points = examine('1/√|ceil(sin(x))|', -3, 6).singularities;
        expect(points.filter(({ kind }) => kind === 'point').map(({ x }) => x.value)).toEqual([
            -Math.PI / 2,
            (3 * Math.PI) / 2,
        ]);
        // Ein Tal zwischen zwei Plateaus ist kein einzelner Wert.
        const { extrema } = examine('min(sin(x)·3x; -14)', 1_000_000, 1_000_010);
        expect(extrema.map(({ kind, isJump }) => [kind, isJump])).toEqual([['minimum', false]]);
    });

    it.each<[string, number, number, number]>([
        ['max(x²;e^(x²))', -1e-5, 1e-5, 0],
        ['max(1+(x-0.3)²;0)', 0.2999, 0.3002, 0.3],
        ['max((x-0.1234567)²+1000000000000;0)', -10, 10, 0.1234567],
        ['1000000+max((x-1/3)²;-1)', -10, 10, 1 / 3],
    ])('findet bei %s den flachen Scheitel genau', (source, from, to, place) => {
        const { extrema, trends } = examine(source, from, to);
        expect(extrema.map(({ kind }) => kind)).toEqual(['minimum']);
        expect(extrema[0]?.x.value).toBeCloseTo(place, 8);
        expect(trends.map(({ direction }) => direction)).toEqual(['falling', 'rising']);
    });

    it('nennt vor dem Ende des Zahlenbereichs den letzten Wert und nicht null', () => {
        const [end] = examine('∛(sin(x))+e^(e^x)', 0, 10).singularities;
        expect(end?.x.value).toBeCloseTo(6.56496, 5);
        expect(end?.below.type === 'finite' && end.below.value.value).toBeGreaterThan(1e308);
    });

    it.each(['floor(100x)', 'floor(50x)', 'floor(1/x)', 'ln(x) mod 0.5', 'max(cos(e^x);-2)'])(
        'gibt bei %s auf, statt einen glatten Verlauf zu behaupten',
        (source) => {
            const result = examine(source);
            expect(result.isIncomplete).toBe(true);
            expect(reportDiscussion(result)[0]?.rows.map(rowToText)[0]).toContain('Sprungstellen');
        },
    );

    it('nennt leere Listen „gefunden“ und nicht bewiesen', () => {
        const lines = linesOf('max(x²+1;2)');
        expect(lines).toContain('Nullstellen: Keine Nullstellen gefunden (numerisch gesucht).');
        expect(lines).toContain(
            'Lücken, Pole und Sprünge: Keine Unstetigkeit gefunden (numerisch gesucht).',
        );
    });

    it('übersieht keine schmale Lücke neben einem steilen Anstieg', () => {
        // e^(1/sin x) verlässt den Zahlenbereich erst 0,0014 vor 3π.
        const { singularities, zeros, trends } = examine('max(e^(1/sin(x));x)', 8, 10);
        const [gap, pole] = singularities.map(({ x }) => x.value);
        expect(singularities).toHaveLength(2);
        expect(gap).toBeCloseTo(9.423368, 5);
        expect(pole).toBeCloseTo(3 * Math.PI, 10);
        expect(zeros).toEqual([]);
        expect(trends.map(({ direction }) => direction)).toEqual(['rising', 'rising']);
    });

    it('hält zu große Werte nicht für eine Lücke', () => {
        const { singularities } = examine('max(x²;e^(x²))', -30, 30);
        expect(singularities.map(({ kind }) => kind)).toEqual(['unknown', 'unknown']);
    });
});

describe('Von Rundung verdeckte Werte', () => {
    /** Neben 0 ist cos x in Gleitkomma schon 1, und floor(cos x) damit auch. */
    it.each<[string, number, number, string, readonly string[]]>([
        ['floor(cos(x))', -1, 0, '{0; 1}', ['x = 0: links 0, rechts 0, dort selbst 1']],
        [
            'cos(x) mod 1',
            0,
            1,
            '≈ {0} ∪ [0.540302; 1)',
            ['x = 0: links 1, rechts 1, dort selbst 0'],
        ],
        [
            'e^(-x²) mod 1',
            0,
            1,
            '≈ {0} ∪ [0.367879; 1)',
            ['x = 0: links 1, rechts 1, dort selbst 0'],
        ],
        ['1/(x²+1) mod 1', 0, 1, '{0} ∪ [0.5; 1)', ['x = 0: links 1, rechts 1, dort selbst 0']],
        ['floor(4-x²)', 0, 0.5, '{3; 4}', ['x = 0: links 3, rechts 3, dort selbst 4']],
        ['asin(x²+1)', 0, 10, '{π/2} ≈ {1.5708}', ['x = 0: dort selbst π/2']],
        [
            'floor(x mod 24)',
            -1,
            1,
            '{0; 1; 23}',
            [
                'x = −1: links 22, rechts 23',
                'x = 0: links 23, rechts 0',
                'x = 1: links 0, rechts 1',
            ],
        ],
        ['floor(x mod 3)', -0.5, 0.5, '{0; 2}', ['x = 0: links 2, rechts 0']],
        [
            '(x+1)·sign(x²)',
            -0.5,
            1,
            '{0} ∪ [0.5; 1) ∪ (1; 2]',
            ['x = 0: links 1, rechts 1, dort selbst 0'],
        ],
    ])('findet bei %s auf [%d; %d] jeden Wert', (source, from, to, range, places) => {
        expect(linesWith('Werte', source, from, to)).toEqual([`Werte im Intervall: ${range}`]);
        const found = linesOf(source, from, to).filter((line) =>
            /^(Sprungstelle|Einzelner Punkt|Verhalten offen|Hebbare Lücke):/.test(line),
        );
        expect(found.map((line) => line.replace(/^.*?: /, ''))).toEqual(places);
    });

    it('trennt einen einzelnen Wert am Rand vom Verlauf daneben', () => {
        const { extrema, trends } = examine('floor(4x-x²)+x', 0, 2);
        expect(extrema).toEqual([]);
        expect(trends.map(({ direction }) => direction)).toEqual(Array(4).fill('rising'));
        expect(linesWith('Sprungstelle: x = 2', 'floor(4x-x²)+x', 0, 2)).toEqual([
            'Sprungstelle: x = 2: links 5, rechts 5, dort selbst 6',
        ]);
    });

    it('lässt offen, was sich an einer nicht erratbaren Stelle nicht feststellen lässt', () => {
        // Bei √(π/2) ist sin(x²) genau 1, bei 0,999·sin(x²) fehlt daran ein Stück.
        expect(linesWith('Verhalten', 'floor(sin(x²))', 0, 2)).toEqual([
            'Verhalten offen: x ≈ 1.25331: links 0, rechts 0, dort selbst nicht bestimmbar',
        ]);
        expect(linesWith('Werte', 'floor(sin(x²))', 0, 2)).toEqual([
            'Werte im Intervall: mindestens {−1; 0}',
        ]);
        expect(linesWith('Verhalten', 'floor(0,999sin(x²))', 0, 2)).toEqual([]);
        expect(linesWith('Verhalten', 'floor(x²)', -1.5, 1.5)).toEqual([]);
    });

    it('behauptet nichts über ein Intervall, das ganz von Rundung verdeckt ist', () => {
        const { trends, zeroRanges, range } = examine('floor(cos(x))', 0, 1e-9);
        expect(trends).toEqual([]);
        expect(zeroRanges).toEqual([]);
        expect(range?.isComplete).toBe(false);
    });

    it('hält eine gerundete Nullstelle neben einer Stufe nicht für eine andere', () => {
        const { zeros, singularities } = examine('((x+1) mod 1)·x', -0.01, 0.01);
        expect(zeros.map(({ x }) => x.value)).toEqual([0]);
        expect(singularities).toEqual([]);
    });

    it.each<[string, number, number, string]>([
        ['max(e^(-x²);0)', -100, 100, '[1/e^10000; 1] ≈ [1.13548·10^(−4343); 1]'],
        ['max(e^(-x²);0)', -800, 800, '[1/e^640000; 1]'],
        ['max(e^(-x);-1)', 0, 1000, '[1/e^1000; 1] ≈ [5.07596·10^(−435); 1]'],
    ])('hält zu kleine Werte von %s auf [%d; %d] nicht für null', (source, from, to, range) => {
        const { zeros, zeroRanges, trends } = examine(source, from, to);
        expect([...zeros, ...zeroRanges]).toEqual([]);
        expect(trends.map(({ direction }) => direction)).not.toContain('constant');
        expect(linesWith('Werte', source, from, to)).toEqual([`Werte im Intervall: ${range}`]);
    });

    it('hält ungenaue Grenzwerte beiderseits einer Lücke nicht für einen Sprung', () => {
        const source = 'x²/2-(x mod 0,5)/(x mod 0,5)';
        expect(linesWith('Sprungstelle', source, 4.2, 6.8)).toEqual([]);
        expect(linesWith('Hebbare Lücke', source, 4.2, 5.2)).toEqual([
            'Hebbare Lücke: x = 4.5: stetig ergänzbar mit 9.125',
            'Hebbare Lücke: x = 5: stetig ergänzbar mit 11.5',
        ]);
    });

    it('hält das Rauschen eines Plateaus nicht für einen Verlauf', () => {
        // x/(3x) schwankt in Gleitkomma um die letzte Stelle.
        const { extrema, singularities, trends } = examine('max((7x) mod 1;x/(3x))', 0, 5);
        expect(extrema).toEqual([]);
        expect(singularities.map(({ kind }) => kind)).toEqual(Array(36).fill('jump'));
        expect(trends.map(({ direction }) => direction)).toEqual(
            Array.from({ length: 70 }, (_, index) => (index % 2 === 0 ? 'constant' : 'rising')),
        );
    });

    it.each<[string, number, number]>([
        ['floor(x²)+cbrt(x)', -10, 10],
        ['round(x²)/10+sin(x)', -10, 10],
        ['cbrt(√(x))·((10sin(x)) mod 0,3)', -5, 8],
    ])('rechnet bei %s auf [%d; %d] nur an den Stufen genau nach', (source, from, to) => {
        const plot = createPlotFunction(source);
        let count = 0;
        const counting: PlotFunction = {
            ...plot,
            valueAt: (x) => {
                count += 1;
                return plot.valueAt(x);
            },
        };
        const { singularities } = discuss(counting, { from, to });
        expect(singularities.length).toBeGreaterThan(20);
        // Je Sprung braucht es seinen Wert und selten eine Handvoll Nachbarn.
        expect(count).toBeLessThan(2 * singularities.length + 40);
    });
});

describe('Schnittpunkte', () => {
    const interval = { from: -10, to: 10 };
    const between = (a: string, b: string, from = -10, to = 10) =>
        searchIntersections(createPlotFunction(a), createPlotFunction(b), { from, to });
    const placesOf = (a: string, b: string, from?: number, to?: number): number[] =>
        between(a, b, from, to).points.map(({ x }) => x.value);

    it('hält Pole nicht für Schnittpunkte', () => {
        expect(placesOf('tan(x)', 'x', -3, 3)).toEqual([0]);
        const all = placesOf('tan(x)', 'x').map((x) => Number(x.toFixed(5)));
        expect(all).toEqual([-7.72525, -4.49341, 0, 4.49341, 7.72525]);
        expect(placesOf('tan(x)', '1/x', 0, 10)).toHaveLength(4);
        expect(placesOf('max(tan(x);-99)', 'x', -3, 3)).toHaveLength(1);
    });

    it('findet Schnittpunkte an Rändern, Berührstellen und Sprüngen', () => {
        expect(placesOf('√(2-x²)', '0')).toEqual([-Math.SQRT2, Math.SQRT2]);
        expect(placesOf('max(x²;1)', '2x-1', -3, 4)).toEqual([1]);
        expect(placesOf('floor(x)', 'x', -3, 3)).toEqual([-3, -2, -1, 0, 1, 2, 3]);
    });

    it.each<[string, string, string]>([
        ['max(x;0)', '0', 'deckungsgleich auf (−10; 0)'],
        ['max(x;0)', 'x', 'deckungsgleich auf (0; 10)'],
        ['|x-1|+|x+1|', '2', 'deckungsgleich auf (−1; 1)'],
        ['(x+1)²', 'x²+2x+1', 'deckungsgleich auf (−10; 10)'],
        ['floor(x/20)', 'floor(x/20)', 'deckungsgleich auf (−10; 10)'],
        ['floor(x)', 'floor(x)+max(x;0)', 'deckungsgleich auf (−10; 0)'],
    ])('%s und %s sind %s', (a, b, expected) => {
        const [f, g] = [createPlotFunction(a), createPlotFunction(b)];
        const { points, overlaps, isComplete } = searchIntersections(f, g, interval);
        const { rows } = reportIntersections([
            { names: ['f1', 'f2'], points, overlaps, isComplete },
        ]);
        expect(rows.map(rowToText)[0]).toBe(`f₁ und f₂: ${expected}`);
        expect(intersect(f, g, interval)).toBeNull();
    });

    it.each<[string, string, number, number, readonly number[]]>([
        ['floor(100x)', '100x', 0.285, 0.295, [29]],
        ['100x', 'floor(100x)', 0.285, 0.295, [29]],
        ['sin(x)', 'floor(sin(x))', 0, 7, [0, 1, 0, -1, 0]],
    ])(
        'nennt zu %s und %s auf [%d; %d] die Höhe an der gemeinten Stelle',
        (a, b, from, to, heights) => {
            const points = intersect(createPlotFunction(a), createPlotFunction(b), { from, to });
            expect(points?.map(({ y }) => y.value)).toEqual(heights);
        },
    );

    it('sagt, ob die Liste bewiesen vollständig ist', () => {
        expect(between('x²', 'x+2').isComplete).toBe(true);
        expect(between('max(x;0)', '2').isComplete).toBe(false);
        expect(between('sin(99x)', '0').outcome).toBe('crowded');
        // Tausend Sprünge heißen nicht, dass es so viele Schnittpunkte gibt.
        expect(between('floor(50x)', 'x').outcome).toBe('unsettled');
        const textOf = (points: [] | 'unsettled', isComplete: boolean) => {
            const names = ['f1', 'f2'] as const;
            const { rows, empty } = reportIntersections([{ names, points, isComplete }]);
            return rows.length === 0 ? empty : rows.map(rowToText).join();
        };
        expect(textOf([], true)).toBe('Keine Schnittpunkte im Intervall.');
        expect(textOf([], false)).toBe('Keine Schnittpunkte gefunden (numerisch gesucht).');
        expect(textOf('unsettled', false)).toBe(
            'f₁ und f₂: nicht bestimmbar, zu viele Sprünge oder Schwingungen',
        );
    });
});

describe('Gerundetes und Exaktes im Bericht', () => {
    it.each([
        ['1/(x³-x-1)', 'Polstelle: x ≈ 1.32472: links −∞, rechts ∞'],
        ['cos(x)-x', 'Nullstelle: N ≈ (0.739085 | 0) (einfach, schneidet die x-Achse)'],
        ['sin(x)/x', 'Werte im Intervall: ≈ [−0.217234; 1)'],
        ['sin(1)+max(x;0)', 'y-Achse: f(0) = sin(1) ≈ 0.841471'],
        ['floor(x²)/3', 'Sprungstelle: x ≈ −9.94987: links 33, rechts ≈ 32.6667'],
        ['floor(x/3)', 'Sprungstelle: x = 3: links 0, rechts 1'],
        ['1/(x³-x-1)', 'fällt: ≈ (√(3)/3; 1.32472) ≈ (0.57735; 1.32472)'],
        ['x²-2', 'Nullstelle: N_1(−√(2) | 0) ≈ (−1.41421 | 0) (einfach, schneidet die x-Achse)'],
        // Mit „≈“ steht nur, was wirklich gerundet ist.
        ['x²-x-3/4', 'Nullstelle: N_1(−1/2 | 0) = (−0.5 | 0) (einfach, schneidet die x-Achse)'],
        ['x²-x-3/4', 'y-Achse: f(0) = −3/4 = −0.75'],
        ['x+5/8', 'y-Achse: f(0) = 5/8 = 0.625'],
        ['x+1/3', 'y-Achse: f(0) = 1/3 ≈ 0.333333'],
        ['x+1/128', 'y-Achse: f(0) = 1/128 = 0.0078125'],
        // Die Dezimalzahl steht bei der Größe, die sie nähert.
        [
            '√(3x-1)+1/(x²-2)',
            'Rand des Definitionsbereichs: x = 1/3 ≈ 0.333333: links nicht definiert, rechts −9/17',
        ],
        ['√(3x-1)+1/(x²-2)', 'Polstelle: x = √(2) ≈ 1.41421: links −∞, rechts ∞'],
        ['tan(x)', 'Polstelle: x = π/2 ≈ 1.5708: links ∞, rechts −∞'],
        ['1/(2x-1)', 'Polstelle: x = 1/2 = 0.5: links −∞, rechts ∞'],
    ])('%s: %s', (source, expected) => {
        expect(linesOf(source).some((line) => line.startsWith(expected))).toBe(true);
    });

    it.each<[string, readonly string[]]>([
        [
            'e^(sin(x))',
            [
                'Wendepunkt: W_1(arcsin(√(5)/2 − 1/2) | e^(√(5)/2 − 1/2)) ≈ (0.666239 | 1.85528)',
                'Wendepunkt: W_2(π − arcsin(√(5)/2 − 1/2) | e^(√(5)/2 − 1/2)) ≈ (2.47535 | 1.85528)',
            ],
        ],
        [
            'sin(x²)',
            [
                'Hochpunkt: H_9(√(66·π)/2 | 1) ≈ (7.19974 | 1)',
                'Tiefpunkt: T_10(√(78·π)/2 | −1) ≈ (7.82694 | −1)',
            ],
        ],
    ])('nennt bei %s auch lange Stellen exakt', (source, expected) => {
        const lines = linesOf(source, 0, 8);
        for (const start of expected) {
            expect(lines.some((line) => line.startsWith(start))).toBe(true);
        }
    });

    it('schreibt vor keine gerundete Zahl ein Gleichheitszeichen', () => {
        const sources = ['1/(x³-x-1)', 'x^5-x-1', 'max(sin(x);x/3)', 'e^x-x²', 'floor(x²)/7'];
        for (const source of sources) {
            const discussion = examine(source, -3, 3);
            const values = discussion.singularities.map(({ x }) => x);
            for (const line of linesOf(source, -3, 3)) {
                const [, digits] = / = (−?\d+\.\d{4,})/.exec(line) ?? [];
                const shown = Number((digits ?? '0').replace('−', '-'));
                const isExactly = digits === undefined || values.some((x) => x.value === shown);
                expect(isExactly, line).toBe(true);
            }
        }
    });

    it.each<[string, number, number, string]>([
        // Als Gleitkommazahl fällt der kleine Summand weg, und übrig bleibt eine glatte Zahl.
        ['x+1E-17', -10, 10, '≈ [−10; 10]'],
        ['x+π·1E-18', -10, 10, '≈ [−10; 10]'],
        ['x²+1E-20', -10, 10, '≈ [1·10^(−20); 100]'],
        ['10^20+x', -1, 5, '≈ {100000000000000000000}'],
        ['5+x²/10^18', -10, 10, '≈ {5}'],
        ['5-x²/10^18', -10, 10, '≈ {5}'],
        ['floor(x)+1E-17', 0, 2, '≈ {1·10^(−17); 1; 2}'],
        ['sin(x+e^x)', -3, 3, '≈ [−1; 1]'],
        ['0.9^(9000x)', 0, 2, 'mindestens ≈ [1.5226·10^(−412); 1]'],
        // Lang, aber genau so gemeint
        ['10^15+x', -1, 5, '[999999999999999; 1000000000000005]'],
        ['10^20·x', -1, 5, '[−100000000000000000000; 500000000000000000000]'],
        ['x+1/8', -1, 1, '[−7/8; 9/8] = [−0.875; 1.125]'],
        ['(x³+x-1)²', -2, 2, '[0; 121]'],
    ])('zeigt bei %s auf [%d; %d], ob die Werte genau sind: %s', (source, from, to, expected) => {
        expect(linesWith('Werte', source, from, to)).toEqual([`Werte im Intervall: ${expected}`]);
    });

    it('kennzeichnet auch Grenzwerte, Extrema und Achsenschnitte als gerundet', () => {
        const lines = linesOf('10+1E-20·|x|/x');
        expect(lines).toContain('x → ∞: f(x) → ≈ 10');
        expect(lines.some((line) => /(?:→|mit|links|rechts) −?\d/.test(line))).toBe(false);
        expect(linesWith('Hochpunkt', 'sin(x)-1E-17', 0, 3)).toEqual([
            'Hochpunkt: H ≈ (π/2 | 1) ≈ (1.5708 | 1) (absolutes Maximum im Intervall)',
        ]);
        expect(linesWith('y-Achse', 'cos(x)+1E-17')).toEqual(['y-Achse: f(0) ≈ 1']);
        expect(linesWith('y-Achse', 'max(x;1)+1E-17')).toEqual(['y-Achse: f(0) ≈ 1']);
    });

    it.each<[string, string, readonly string[]]>([
        // Die Nullstelle liegt um 10⁻¹⁷/4 neben 1.
        ['x³+x-2+1E-17', 'Nullstelle', ['N ≈ (1 | 0) (einfach, schneidet die x-Achse)']],
        ['x³+x-2', 'Nullstelle', ['N(1 | 0) (einfach, schneidet die x-Achse)']],
        [
            '1/(x³+x-2+1E-17)',
            'Polstelle',
            ['x ≈ 1: links −∞, rechts ∞ (Polstelle mit Vorzeichenwechsel)'],
        ],
        ['|x³+x-2+1E-17|', 'steigt', ['≈ (1; 3)']],
        ['|x³+x-2|', 'steigt', ['(1; 3)']],
    ])('zeigt bei %s, ob die Stelle genau ist', (source, label, expected) => {
        expect(linesWith(label, source, -3, 3)).toEqual(
            expected.map((line) => `${label}: ${line}`),
        );
    });

    it('kennzeichnet an einer Sprungstelle beide Seiten', () => {
        expect(linesWith('Sprungstelle', '10^17·floor(x)+1/3', 1, 2)).toEqual([
            'Sprungstelle: x = 1: links ≈ 0.333333, rechts ≈ 100000000000000000',
            'Sprungstelle: x = 2: links ≈ 100000000000000000, rechts ≈ 200000000000000000',
        ]);
        expect(linesWith('Sprungstelle', 'floor(x)·√2', 1, 1.5)).toEqual([
            'Sprungstelle: x = 1: links 0, rechts ≈ 1.41421',
        ]);
        expect(linesWith('Sprungstelle', 'floor(x)', 1, 1.5)).toEqual([
            'Sprungstelle: x = 1: links 0, rechts 1',
        ]);
    });

    it.each<[string, number, number, string]>([
        // Beide Enden haben dieselbe Gleitkommazahl, stehen aber genau da.
        ['x+10^16', -1, 0, '[9999999999999999; 10000000000000000]'],
        ['-x-10^16', -1, 0, '[−10000000000000000; −9999999999999999]'],
        // 10¹⁶ + 3 hat keine Gleitkommazahl, und die nächste verrät das nicht.
        ['x+10^16', -1, 3, '≈ {10000000000000000}'],
        ['x+10^16', 3, 9, '≈ {10000000000000000}'],
        ['x+√2·10^17', 0, 1, '≈ {141421000000000000}'],
    ])(
        'nennt bei %s auf [%d; %d] keinen Einzelwert als genau: %s',
        (source, from, to, expected) => {
            expect(linesWith('Werte', source, from, to)).toEqual([
                `Werte im Intervall: ${expected}`,
            ]);
        },
    );

    it('schreibt ohne ≈ nur die wahren Enden des Wertebereichs', async () => {
        /** Liest −3/4 und 1·10^(−20) als Bruch. */
        const read = (written: string): Rational => {
            const [, digits = '', exponent = '0', divisor = '1'] =
                /^(-?[\d.]+)(?:·10\^\(?(-?\d+)\)?)?(?:\/(\d+))?$/.exec(
                    written.replaceAll('−', '-'),
                ) ?? [];
            const value = parseRational(`${digits}E${exponent}`);
            if (value === null) throw new Error(`nicht lesbar: ${written}`);
            return divide(value, rational(BigInt(divisor)));
        };
        await fc.assert(
            fc.property(
                fc.integer({ min: 1, max: 999 }),
                fc.boolean(),
                fc.integer({ min: -25, max: 22 }),
                fc.integer({ min: -20, max: 20 }),
                fc.integer({ min: 1, max: 30 }),
                (size, isNegative, exponent, from, width) => {
                    const constant = `${isNegative ? '-' : ''}${size}E${exponent}`;
                    const [line = ''] = linesWith('Werte', `x+(${constant})`, from, from + width);
                    if (line.includes('≈')) return;
                    const [, low = '', high = ''] = /: \[([^;]+); ([^\]]+)\]/.exec(line) ?? [];
                    const shift = parseRational(constant) ?? rational(0n);
                    expect(read(low), line).toEqual(add(shift, rational(BigInt(from))));
                    expect(read(high), line).toEqual(add(shift, rational(BigInt(from + width))));
                },
            ),
            { numRuns: 150 },
        );
    });

    it('verwendet überall denselben Namen', () => {
        const [overview] = reportDiscussion(examine('x+1'), 'f2');
        const lines = overview?.rows.map(rowToText) ?? [];
        expect(lines).toContain('y-Achse: f_2(0) = 1');
        expect(lines).toContain('x → ∞: f_2(x) → ∞');
    });
});
