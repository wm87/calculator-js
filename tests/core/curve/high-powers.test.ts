import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps } from '../../../src/core/budget.ts';
import type { Value } from '../../../src/core/calculus/value.ts';
import { discuss, type Discussion } from '../../../src/core/curve/discussion.ts';
import { searchIntersections } from '../../../src/core/curve/intersection.ts';
import { createPlotFunction } from '../../../src/core/curve/plot-function.ts';
import { reportDiscussion, rowToText } from '../../../src/core/curve/report.ts';

const examine = (source: string, from: number, to: number): Discussion =>
    discuss(createPlotFunction(source), { from, to });

const places = (points: readonly { readonly x: { readonly value: number } }[]): number[] =>
    points.map(({ x }) => x.value);

const rowsOf = (discussion: Discussion, label: string): string[] =>
    reportDiscussion(discussion)
        .flatMap(({ rows }) => rows)
        .filter((row) => row.label === label)
        .map(rowToText);

function expectPlaces(actual: readonly number[], expected: readonly number[]): void {
    expect(actual, actual.join('; ')).toHaveLength(expected.length);
    for (const [index, value] of actual.entries()) {
        const target = expected[index] ?? NaN;
        expect(Math.abs(value - target), `${value} statt ${target}`).toBeLessThanOrEqual(
            1e-6 * Math.max(1, Math.abs(target)),
        );
    }
}

// Unter 2^(−1022) hat ein Funktionswert nur noch wenige Stellen und fällt in Stufen.
describe('Werte an der Grenze des Zahlenbereichs', () => {
    it.each<[string, number, number, readonly string[]]>([
        ['1/(1+x^365)', -100, 100, ['pole -1']],
        ['1/(1+x^365)', -10, 10, ['pole -1']],
        ['1/x^365', -100, 100, ['pole 0']],
        ['1/x^365', -3, 3, ['pole 0']],
        ['1/(5x^365)+1/x', -3, 3, ['pole 0']],
        ['1/(x^365*(x-1))', -3, 3, ['pole 0', 'pole 1']],
        ['1/(1+|x|^365)', -100, 100, []],
        ['(x²+1)/(1+(3x)^150)', -100, 100, []],
    ])(
        'erfindet bei %s auf [%d; %d] weder Sprünge noch Nullstellen',
        (source, from, to, expected) => {
            const start = spentSteps();
            const { singularities, zeros, zeroRanges } = examine(source, from, to);
            expect(spentSteps() - start).toBeLessThan(600_000);
            expect(singularities.map(({ x, kind }) => `${kind} ${x.value}`)).toEqual(expected);
            expect(places(zeros)).toEqual([]);
            expect(zeroRanges).toEqual([]);
        },
    );

    it.each<[string, number, number]>([
        ['x^400', -100, 100],
        ['(2x)^150', -100, 100],
        ['x^200', -100, 100],
        ['(5x)^201', -100, 100],
        ['(5x)^365', -100, 100],
    ])('kennt bei %s auf [%d; %d] nur die Nullstelle 0', (source, from, to) => {
        const { singularities, zeros, zeroRanges, open } = examine(source, from, to);
        expect(places(zeros)).toEqual([0]);
        expect([singularities, zeroRanges, open]).toEqual([[], [], []]);
    });

    // Als Gleitkommazahl sind die Werte rechts null, als Bruch zu lang, und wirklich null sind sie nie.
    it.each<[string, number, number]>([
        ['1.1^(-900x)*(2+floor(x))', 0, 40],
        ['(2+floor(9x))^2*e^(-900)*0.9^(900x)', 0, 40],
        ['max(1.1^(-900x);0)', 0, 40],
        // Am Rand rechnet der genaue Wert weiter, wo daneben der Nenner schon überläuft.
        ['max(1/(1+x^328);0)', 1, 9],
        ['10^(-310)+1/(1+x^370)*(3+floor(4x)^2)', -10, 10],
        ['0.8^(713x)*(5+floor(6x)^2)*1/(1+x^536)', -40, 40],
    ])('hält %s auf [%d; %d] nirgends für null', (source, from, to) => {
        const { zeros, zeroRanges, trends } = examine(source, from, to);
        expect([zeros, zeroRanges]).toEqual([[], []]);
        expect(trends.filter(({ direction }) => direction === 'constant')).toEqual([]);
    });

    it('findet bei Produkten positiver Funktionen nie eine Nullstelle', async () => {
        const base = fc.integer({ min: 1, max: 9 });
        const height = fc.integer({ min: 60, max: 600 });
        const tiny = fc.oneof(
            base.map((k) => `e^(-${k}*x^2)`),
            fc.tuple(base, height).map(([b, n]) => `1.${b}^(-${n}x)`),
            fc.tuple(base, height).map(([b, n]) => `0.${b}^(${n}x)`),
            height.map((n) => `1/(1+x^${2 * Math.floor(n / 2)})`),
            height.map((n) => `e^(-${n})`),
        );
        const stepped = fc.oneof(
            fc.tuple(base, base).map(([a, k]) => `(${a}+floor(${k}x)^2)`),
            base.map((k) => `(3+sin(floor(${k}x)))`),
            fc.constant('max(1;x)'),
        );
        await fc.assert(
            fc.property(tiny, stepped, tiny, fc.boolean(), (first, step, second, isSum) => {
                const source = `${first}*${step}${isSum ? '+' : '*'}${second}`;
                const { zeros, zeroRanges } = examine(source, 0, 30);
                expect([zeros, zeroRanges], source).toEqual([[], []]);
            }),
            { numRuns: 40 },
        );
    });

    // Einzelne genaue Werte bestehen hier aus Zahlen mit Zehntausenden von Stellen.
    it('begrenzt den Aufwand für genaue Werte', () => {
        const start = spentSteps();
        examine('1/(1+x^598)+1/(1+x^354)*(3+sin(floor(3x)))', -40, 40);
        expect(spentSteps() - start).toBeLessThan(500_000);
    });

    it('nennt den Abschnitt, auf dem 0,9^(900x)·floor(x) wirklich null ist', () => {
        const { zeroRanges } = examine('0.9^(900x)*floor(x)', 0, 40);
        expect(zeroRanges.map(({ from, to }) => [from.value, to.value])).toEqual([[0, 1]]);
    });

    it.each<[string, number, number, string]>([
        // An der Sprungstelle 1/6 ist die Potenz 42^(−365).
        ['(x/7)^365+floor(6x)', 0, 0.3, 'links ≈ 0, rechts ≈ 1'],
        // Links von 10 ist die Funktion noch etwa 10^(−41).
        ['(1-erf(x))*e^x+floor(x/10)', 1, 15, 'links ≈ 0, rechts ≈ 1'],
        ['floor(6x)', 0, 0.3, 'links 0, rechts 1'],
    ])(
        'nennt an der Stufe von %s auf [%d; %d], was genau ist: %s',
        (source, from, to, expected) => {
            const line = rowsOf(examine(source, from, to), 'Sprungstelle').at(-1);
            expect(line).toContain(expected);
        },
    );

    // 0 erreicht die Funktion nie: Bei 33 ist sie noch etwa 10^(−473).
    it.each<[string, string]>([
        ['e^(-x^2)*(5+sin(floor(6x)))', '10^(−473); '],
        // Hier ist sie auf [0; 1/6) wirklich null.
        ['e^(-x^2)*floor(6x)', '[0; '],
    ])('nennt den kleinsten Wert von %s mit %s', (source, expected) => {
        const line = rowsOf(examine(source, 0, 33), 'Werte im Intervall').at(-1);
        expect(line).toContain(expected);
    });
});

// (uⁿ − 1)/(u − 1) ist die Summe 1 + u + … + uⁿ⁻¹, wie sie bei Raten und Renten vorkommt.
describe('geometrische Summen', () => {
    // Weit außen sind die Werte als Gleitkommazahlen ∞, und die Ableitungen sind zu lang.
    it.each<[string, number, number, readonly number[], readonly number[], readonly string[]]>([
        ['((x/20)^720-1)/(x/20-1)', -100, 100, [-20], [], ['rising', 'rising']],
        ['((x/20)^720-1)/(x/20-1)', -300, 300, [-20], [], ['rising', 'rising']],
        [
            '(x/20)^720-((x/20)^720-1)/(x/20-1)',
            -100,
            100,
            [-19.969520355399663, 40],
            [39.94436701],
            ['falling', 'falling', 'rising'],
        ],
    ])('untersucht %s auf [%d; %d]', (source, from, to, zeros, extrema, directions) => {
        const discussion = examine(source, from, to);
        expectPlaces(places(discussion.zeros), zeros);
        expectPlaces(places(discussion.extrema), extrema);
        expect(discussion.trends.map(({ direction }) => direction)).toEqual(directions);
        expect(discussion.singularities.map(({ x, kind }) => [x.value, kind])).toEqual([
            [20, 'gap'],
        ]);
    });

    it.each<[string, number, number, string, string]>([
        ['((x/20)^360-1)/(x/20-1)', -300, 300, 'x = 20', '360'],
        ['((x/100)^365-1)/(x/100-1)', -100, 1000, 'x = 100', '365'],
        ['(x/20)^365-5*((x/20)^365-1)/(x/20-1)', -100, 100, 'x = 20', '−1824'],
        ['((x/20)^480-1)/(x/20-1)', -100, 100, 'x = 20', '480'],
    ])('kennt die Lücke von %s auf [%d; %d]: %s, ergänzbar mit %s', (source, from, to, x, y) => {
        const rows = rowsOf(examine(source, from, to), 'Hebbare Lücke');
        expect(rows.map((row) => row.replace('≈ ', ''))).toEqual([
            expect.stringContaining(`${x}: stetig ergänzbar mit ${y}`),
        ]);
    });
});

// Neben einer hebbaren Lücke ist die Funktion unauffällig, und ein Raster trifft sie selten.
describe('Lücken an Nullstellen eines Nenners', () => {
    it.each<[string, number, number, readonly number[]]>([
        ['(x^2-1.7689)/(x-1.33)+floor(x/9)', -3, 5.1, [0, 1.33]],
        ['(x-1/3)/(3x-1)+floor(x/9)', -1, 1.1, [0, 1 / 3]],
        ['(x^4-4)/(x^2-2)+floor(x/9)', -3, 5, [-Math.SQRT2, 0, Math.SQRT2]],
        ['max(x;0)/(1/(x-1.33))', -3, 5.1, [1.33]],
        // Dieser Nenner springt bei 1 von −0,5 auf 0,5; die Funktion ist dort 4x.
        ['x/(floor(x)-0.5)/(floor(x)-0.5)', 0.5, 1.5, []],
        ['floor(x)/(x^2+1)', 0.5, 0.9, []],
        ['max(x;2)/(x-1.33)', -3, 5.1, [1.33]],
    ])('findet die von %s auf [%d; %d]', (source, from, to, expected) => {
        expectPlaces(places(examine(source, from, to).singularities), expected);
    });
});

// Neben einer Stelle dieser Funktionen sind ganze Bereiche als Gleitkommazahlen gleich.
describe('Stellen, die nur die genaue Rechnung zeigt', () => {
    // Die Dezimalwerte hat eine Halbierung von f′ mit 2600 Stellen ohne den Kern bestimmt.
    it.each<[string, number, number, readonly number[]]>([
        ['1/(1+(x/3)^501)+1/(2+x^240)', -10, 10, [-8.261864452970459, -2.099697397918814, 0]],
        ['1/(1+(1+0.01x)^360)+1/(2+x^301)', -1000, 100, [-102.06741270566816]],
        [
            '1/(1+(2-x/2)^30)+1/(2+x^301)',
            -5,
            10,
            [
                -1.1121146140232947, -0.9065494732745462, 0.9522715859560444, 1.0510498637519903,
                3.999998808165105,
            ],
        ],
        [
            '1/(1+(9x+8)^301)+1/(2+x^480)',
            -1000,
            1000,
            [-38.794334499294855, -1.0014273392375792, -0.998409942991619, -0.8102965361626971],
        ],
        ['1/(1+((x-2)/20)^3650)+1/(2+x^360)', -10, 10, [0]],
        ['(x/3)^120/(1+(x/3)^121)', -2, 2, [0]],
        ['floor(x)+(8x-7)^1000', 0, 0.99, [0.875]],
    ])('findet alle Extrema von %s auf [%d; %d]', (source, from, to, expected) => {
        const discussion = examine(source, from, to);
        expectPlaces(places(discussion.extrema), expected);
        // Über einen Pol hinweg gibt es keinen gemeinsamen Verlauf.
        const poles = places(discussion.singularities);
        for (const { from: start, to: end } of discussion.trends)
            expect(poles.filter((x) => x > start.value && x < end.value)).toEqual([]);
    });

    it.each<[string, number, number, readonly number[]]>([
        ['(3+sin(floor(x)))*(1-x/2)^501', -5, 5, [2]],
        ['(3+sin(floor(x)))*(1-x/2)^480', -5, 5, [2]],
        ['(3+sin(floor(x)))*(1-x/2)^600', -5, 5, [2]],
        ['(3+sin(floor(x)))*((x-3)/12)^360', -5, 5, [3]],
        ['(x/3)^120/(1+(x/3)^121)', -2, 2, [0]],
        // Beide Seiten der ersten sind kleiner als 10^(−762); das Minimum bei −38,79 zählt nicht dazu.
        ['1/(1+(9x+8)^301)+1/(2+x^480)', -1000, 1000, [-38.694394061874895, -1.0005393421207034]],
        // Um 1,5 und √2 ist der Rest neben der 1 nur noch in der Formel zu sehen.
        ['(3+sin(floor(x)))*(1-2x/3)^501+floor(x)-1', 1.1, 1.9, [1.5]],
        ['(3+sin(floor(x)))*(x²-2)^3+floor(x)-1', 1.1, 1.9, [Math.SQRT2]],
        // Selbst sie trifft das Vorzeichen erst 0,001 daneben; eine Stelle dazwischen wäre geraten.
        ['(3+sin(floor(x)))*(x²-2)^501+floor(x)-1', 1.1, 1.9, []],
        // Hier hebt sich etwas auf; der Wert ist wirklich null und nicht nur zu klein.
        ['min(sin(2x+1);2x+1)*e^(x/3)+e^(x/3)', -3, 3, [-1, (3 * Math.PI - 2) / 4]],
    ])('findet genau die Nullstellen von %s auf [%d; %d]', (source, from, to, expected) => {
        const { zeros, zeroRanges } = examine(source, from, to);
        expectPlaces(places(zeros), expected);
        expect(zeroRanges).toEqual([]);
    });

    // Der veränderliche Summand ist überall kleiner als der Rundungsfehler des anderen.
    it.each<[string, readonly string[]]>([
        ['asinh(floor(x)+2)', ['constant', 'constant', 'constant']],
        ['asinh(floor(x)+2)+e^(-x^2)', ['falling', 'falling', 'falling']],
        ['asinh(floor(x)+2)+e^(x-60)', ['rising', 'rising', 'rising']],
        // Die Funktion steigt, aber so wenig weist auch die genaue Rechnung nicht mehr nach.
        ['asinh(floor(x)+2)+10^(-5000)*x', []],
    ])('kennt den Verlauf von %s auf jeder Stufe', (source, expected) => {
        const { trends } = examine(source, 6.2, 9);
        expect(trends.map(({ direction }) => direction)).toEqual(expected);
    });

    // Dahinter ändert sich f noch lange nicht in Gleitkomma: 0,1³⁰⁰ ist null und 1 + 0,8³⁰⁰ ist 1.
    it.each<[string, number, number, readonly string[], number]>([
        ['max(x;0)^300', -5, 5, ['constant -5.000 0.000', 'rising 0.000 5.000'], 1],
        ['max(x;0)^300', -0.05, 5, ['constant -0.050 0.000', 'rising 0.000 5.000'], 1],
        ['max(x;0)^300+1', -5, 5, ['constant -5.000 0.000', 'rising 0.000 5.000'], 0],
        ['1-min(x;0)^300', -5, 5, ['rising -5.000 0.000', 'constant 0.000 5.000'], 0],
        [
            'max(x²-2;0)^40',
            -5,
            5,
            ['falling -5.000 -1.414', 'constant -1.414 1.414', 'rising 1.414 5.000'],
            1,
        ],
    ])(
        'lässt das Plateau von %s auf [%d; %d] enden, wo f steigt',
        (source, from, to, expected, count) => {
            const { trends, zeroRanges } = examine(source, from, to);
            const courses = trends.map(({ direction, from: start, to: end }) =>
                [direction, start.value.toFixed(3), end.value.toFixed(3)].join(' '),
            );
            expect(courses).toEqual(expected);
            expect(zeroRanges).toHaveLength(count);
        },
    );

    it('nennt einen Tiefpunkt, dessen Wert keine Gleitkommazahl ist, nicht null', () => {
        const discussion = examine('max(((x^2-x-1/3)^2+10^(-8))^60;0)', 0, 3);
        expect(places(discussion.zeros)).toEqual([]);
        expect(rowsOf(discussion, 'Tiefpunkt')).toEqual([
            expect.stringContaining('T ≈ (1.26376 | 1·10^(−480))'),
        ]);
    });

    // Der Unterschied ist überall kleiner als die Rundungsfehler beider Werte.
    it.each<[string, string, number, number, readonly number[], number]>([
        ['asinh(floor(x)+2)+10^(-20)*(x-1.4)', 'asinh(floor(x)+2)', 1.1, 1.9, [1.4], 0],
        ['max(x;0)^300+1', '1+max(x-9;0)', -1, 0.9, [], 1],
        ['asinh(floor(x)+2)', 'asinh(3)', -1, 3, [], 1],
        ['(3+sin(floor(x)))*(1-2x/3)^501', '10^(-200)*(1-2x/3)', 1.1, 1.9, [1.5], 0],
    ])(
        'findet, was %s und %s auf [%d; %d] gemeinsam haben',
        (first, second, from, to, expected, count) => {
            const [f, g] = [first, second].map((source) => createPlotFunction(source));
            if (f === undefined || g === undefined) throw new Error('Funktion fehlt');
            const { points, overlaps } = searchIntersections(f, g, { from, to });
            expectPlaces(places(points), expected);
            expect(overlaps).toHaveLength(count);
        },
    );

    // Zwischen −1 und 0 steigt diese Funktion um 10^(−30), in Gleitkomma aber erst ab 2.
    it('hält den Verlauf offen, wo auf ein Plateau eine unsichtbare Stufe folgt', () => {
        const source = '1+min(max(x+1;0)^300;10^(-30))+max(x-2;0)';
        const { trends } = examine(source, -5, 5);
        expect(trends.map(({ direction, from }) => [direction, from.value])).toEqual([
            ['rising', 2],
        ]);
        // Bei 2 unterscheiden sich beide um diese 10^(−30).
        const [f, one] = [source, '1'].map((text) => createPlotFunction(text));
        if (f === undefined || one === undefined) throw new Error('Funktion fehlt');
        const { points } = searchIntersections(f, one, { from: -5, to: 5 });
        expect(places(points)).not.toContain(2);
    });

    it.each<[string, number, number, number]>([
        ['(3+sin(floor(x)))*(x²-2)^501+floor(x)-1', 1.1, 1.9, 700_000],
        // Neben 0 bleibt von diesem Unterschied −x⁴/(x² + 3), bei 10^(−300) also 10^(−1200).
        ['3/(x²+3)*max(x*x;0)-min(x/5;x²)', -5, 5, 20_000],
    ])('rechnet für %s auf [%d; %d] nur begrenzt genau', (source, from, to, most) => {
        const start = spentSteps();
        examine(source, from, to);
        expect(spentSteps() - start).toBeLessThan(most);
    });

    // Links von −1,0465 sind die Werte zu groß für eine Gleitkommazahl, aber vorhanden.
    it.each<[string, number, number, string]>([
        ['1.6^(-1443x)*max(1;x)/(1+x^504)', -40, 40, 'unknown'],
        ['max(1;x)*√(x+1)', -40, 40, 'undefined'],
    ])(
        'hält bei %s auf [%d; %d] links der ersten Stelle fest: %s',
        (source, from, to, expected) => {
            const { singularities } = examine(source, from, to);
            expect(singularities[0]?.below.type).toBe(expected);
        },
    );

    // Vergleiche gelingen meist schon an der hingeschriebenen Formel, ohne ausgerechnete Brüche.
    it.each<[string, number, number]>([
        ['1/(1+(1+0.01x)^360)+1/(2+x^301)', -1000, 100],
        ['1/(1+(x/3)^501)+1/(2+x^240)', -10, 10],
        ['1/(1+(2-x/2)^30)+1/(2+x^301)', -5, 10],
        ['1/(1+(9x+8)^301)+1/(2+x^480)', -1000, 1000],
        ['1/(1+x^598)*(3+sin(floor(3x)))', -5, 5],
    ])('schreibt für %s auf [%d; %d] nur wenige lange Brüche aus', (source, from, to) => {
        const f = createPlotFunction(source);
        let digits = 0;
        const valueAt = (x: Value): Value => {
            const height = f.valueAt(x);
            digits += height.exact?.key.length ?? 0;
            return height;
        };
        discuss({ ...f, valueAt }, { from, to });
        expect(digits).toBeLessThan(80_000);
    });
});

// Trifft keine Gleitkommazahl die Nullstelle, bleibt dort ein winziger Wert übrig.
describe('Nullstellen ohne Vorzeichenwechsel', () => {
    const ROOTS = [(-1 - Math.sqrt(13)) / 2, (Math.sqrt(13) - 1) / 2];

    it.each<[string, number, number, readonly number[]]>([
        ['max(1;x)*abs(7x-3)', -5, 5, [3 / 7]],
        ['max(1;x)*(9x+2)^20', -5, 5, [-2 / 9]],
        ['(3+sin(floor(x)))*(9x+2)^150', -5, 5, [-2 / 9]],
        ['max(1;x)*(x^2+x-3)^2', -5, 5, ROOTS],
        ['max(1;x)*(x^2+x-3)^4', -5, 5, ROOTS],
        ['max(1;x)*(x^2+x-3)^100', -5, 5, ROOTS],
        ['abs(sin(x)-0.3)*floor(x+20)', 0, 3, [Math.asin(0.3), Math.PI - Math.asin(0.3)]],
        ['max(1;x)*(x-10^(-7)/3)^2', -5, 5, [1e-7 / 3]],
    ])('findet die von %s auf [%d; %d] samt Tiefpunkt', (source, from, to, expected) => {
        const discussion = examine(source, from, to);
        expectPlaces(places(discussion.zeros), expected);
        const lowest = discussion.extrema.filter(({ y }) => y.value === 0);
        expectPlaces(places(lowest), expected);
        expect(rowsOf(discussion, 'Werte im Intervall')[0]).toContain('≈ [0; ');
    });

    it.each<[string, string]>([
        ['max((x^2-x-1/3)^2+10^(-20);0)', '1·10^(−20)'],
        ['max((x^2-x-1/3)^2+10^(-20);0)^4', '1·10^(−80)'],
        ['max(((x^2-x-1/3)^2+10^(-12))^60;0)', '1.00001·10^(−720)'],
    ])('hält das Minimum von %s nicht für null, sondern nennt %s', (source, expected) => {
        const discussion = examine(source, 0, 3);
        expect(places(discussion.zeros)).toEqual([]);
        expect(rowsOf(discussion, 'Tiefpunkt')).toEqual([expect.stringContaining(expected)]);
    });
});

describe('Nullstellen und Extrema hoher Potenzen', () => {
    // Die Dezimalwerte hat eine Halbierung mit 60 Stellen ohne den Kern bestimmt.
    it.each<[string, number, number, readonly number[]]>([
        ['(1+x/12)^480-2*(1+x/12)^479+2', 0, 20, [0.017413860210742784, 12]],
        ['100*(1+x/12)^365-500*((1+x/12)^365-1)/(x/12)', 1, 100, [60]],
        ['(1+x/365)^730-(1+x/365)^729-500', -1000, 100, [-732.7731003928429, 5.271007970864637]],
        ['(1+x/100)^480-2*(1+x/100)^479+2', 0, 150, [0.14511550175618987, 100]],
        ['(x³-x²)*e^x-x*3^x', -3, 5, [-0.5923639560690325, 0, 1.6967159178059519]],
    ])('findet alle Nullstellen von %s auf [%d; %d]', (source, from, to, expected) => {
        const { zeros, open } = examine(source, from, to);
        expectPlaces(places(zeros), expected);
        expect(open).toEqual([]);
    });

    it('findet das Minimum zwischen den Nullstellen 0 und 1 von x³·(x − 1)·(eˣ − 2 + 5·3ˣ)', () => {
        const { extrema } = examine('((e^x-2)+5*3^x)*(x³-x²)*x', 0.1, 10);
        expectPlaces(places(extrema), [0.8003286718619388]);
        expect(extrema[0]?.y.value).toBeCloseTo(-1.2561084625241319, 6);
    });

    // Bei 25π/2 läuft die Ableitung über; ohne ihr Vorzeichen bliebe auch die Stelle davor offen.
    it('findet bei sin(x)·e^(x²)/(1+e^(x²)) auch das Minimum an der Stelle 23π/2', () => {
        const { extrema } = examine('sin(x)*e^(x^2)/(1+e^(x^2))', -100, 100);
        const inner = places(extrema).filter((x) => x > 30 && x < 38);
        expectPlaces(inner, [(21 * Math.PI) / 2, (23 * Math.PI) / 2]);
    });

    it.each<[string, number, number, number]>([
        ['((x-6)/5)^240/(1+((x-6)/5)^228)-x', -7, 19, 10.920699642503383],
        ['((x-6)/1000)^48-(100*(5x-6)^2000+1)', -10, 100, 1.0249280800299465],
    ])('findet das einzige Extremum von %s auf [%d; %d]', (source, from, to, expected) => {
        const { extrema, open } = examine(source, from, to);
        expectPlaces(places(extrema), [expected]);
        expect(open).toEqual([]);
    });

    // Am Pol und am Sprung wechselt das Vorzeichen ohne Nullstelle.
    it.each<[string, number, number]>([
        ['(e^x-x-2+cos(x))*ln(x)+x^3+2+1/(x-1.2345)', 1, 1.3],
        ['sign(x-0.777)+x^400/10^130', -1, 1],
    ])(
        'hält bei %s auf [%d; %d] den Vorzeichenwechsel nicht für eine Nullstelle',
        (source, from, to) => {
            expect(places(examine(source, from, to).zeros)).toEqual([]);
        },
    );
});
