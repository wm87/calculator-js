import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatTerm, toText } from '../../../src/core/calculus/notation.ts';
import { parseConstant } from '../../../src/core/calculus/parse.ts';
import { fromTerm } from '../../../src/core/calculus/value.ts';
import {
    discuss,
    intersect,
    type Discussion,
    type Edge,
    type Value,
} from '../../../src/core/curve/discussion.ts';
import { createPlotFunction } from '../../../src/core/curve/plot-function.ts';
import {
    reportDiscussion,
    reportIntersections,
    rowToText,
    writeFunction,
} from '../../../src/core/curve/report.ts';

const examine = (source: string, from = -10, to = 10): Discussion =>
    discuss(createPlotFunction(source), { from, to });
/** Exakte Werte als Term, genäherte mit Tilde */
const show = ({ value, exact }: Value): string =>
    exact === null ? `~${Number(value.toPrecision(6))}` : formatTerm(exact);
const edge = (side: Edge): string => {
    if (side.type === 'finite') return show(side.value);
    if (side.type === 'infinite') return side.sign > 0 ? '∞' : '−∞';
    return side.type;
};
const points = (items: readonly { readonly x: Value; readonly y: Value }[]): string[] =>
    items.map(({ x, y }) => `(${show(x)}|${show(y)})`);
const sections = (
    items: readonly { readonly from: Value; readonly to: Value; readonly direction: string }[],
): string[] => items.map(({ from, to, direction }) => `${direction} ${show(from)}…${show(to)}`);
/** Teile des Wertebereichs, durch ∪ verbunden */
const range = ({ range: values }: Discussion): string => {
    if (values === null) return '–';
    const parts = values.parts.map(({ low, high }) => {
        const [a, b] = [low.value, high.value].map((end) => (end === null ? '∞' : show(end)));
        return `${low.isAttained ? '[' : '('}${a}; ${b}${high.isAttained ? ']' : ')'}`;
    });
    return `${values.isComplete ? '' : 'mindestens '}${parts.join(' ∪ ')}`;
};

describe('Werte über dem Zahlenbereich', () => {
    it.each([
        ['e^(x³)', -10, 10, '[1/e^1000; e^1000]', 'rising −10…10'],
        ['e^(e^x)', -10, 10, '[e^(1/e^10); e^(e^10)]', 'rising −10…10'],
        ['e^(x²)', -30, 30, '[1; e^900]', 'falling −30…0'],
        ['e^(x²)', 30, 40, '[e^900; e^1600]', 'rising 30…40'],
        ['-e^(x²)', -30, 30, '[−e^900; −1]', 'rising −30…0'],
    ])('%s auf [%d; %d] nimmt Werte aus %s an', (source, from, to, expected, trend) => {
        const result = examine(source, from, to);
        expect(range(result)).toBe(expected);
        expect(sections(result.trends)[0]).toBe(trend);
        expect(createPlotFunction(source).value(to)).toBe(
            source.startsWith('-') ? -Infinity : Infinity,
        );
    });

    it('findet den Pol, dessen Umgebung überläuft', () => {
        const result = examine('√(sinh(6/x))', -3, 3);
        expect(result.singularities.map(({ x, kind }) => `${kind} ${show(x)}`)).toEqual(['pole 0']);
        expect(range(result)).toBe('[√(sinh(2)); ∞)');
        expect(createPlotFunction('√(sinh(6/x))').isAllowed(0.001)).toBe(true);
    });

    it('schreibt sie mit Zehnerpotenz oder als Größenordnung', () => {
        const rowOf = (source: string, from: number, to: number): string =>
            reportDiscussion(examine(source, from, to))
                .flatMap(({ rows }) => rows)
                .filter(({ label }) => label === 'Werte im Intervall')
                .map(rowToText)
                .join();
        expect(rowOf('e^(x²)', 30, 40)).toBe(
            'Werte im Intervall: [e^900; e^1600] ≈ [7.32881·10^390; 7.43312·10^694]',
        );
        // f′/x¹⁹⁹ ist mindestens 200·3 − 101·4: Die Funktion steigt, die Ränder sind alles.
        expect(rowOf('x^200·(sin(x)+cos(3x+1)+5)+e^x', 100, 101)).toBe(
            'Werte im Intervall: ≈ [5.32296·10^400; 3.44574·10^401]',
        );
        // Diese Zehnerpotenzen hat eine unabhängige Rechnung mit Logarithmen bestätigt.
        expect(rowOf('0.9^x', 0, 9000)).toBe('Werte im Intervall: ≈ [1.5226·10^(−412); 1]');
        expect(rowOf('(1+1/x)^x', 1, 10_000)).toBe(
            'Werte im Intervall: [2; (10001/10000)^10000] ≈ [2; 2.71815]',
        );
        expect(rowOf('1.05^x', 0, 20_000)).toBe('Werte im Intervall: [1; über 10³⁰⁸]');
    });

    // Aus den Logarithmen: f(4,70298) = −1,4458·10³³⁴ und f(7,83831) = 2,0245·10⁴⁴⁵.
    it('nennt an gerundeten Stellen die Größenordnung und nicht 0', () => {
        const lines = reportDiscussion(examine('x^500·cos(x)', 0, 10))
            .flatMap(({ rows }) => rows)
            .map(rowToText);
        expect(lines).toEqual(
            expect.arrayContaining([
                'Werte im Intervall: [unter −10³⁰⁸; über 10³⁰⁸]',
                'Hochpunkt: H_1 ≈ (1.56766 | 1.32544·10^95) (lokales Maximum)',
                'Tiefpunkt: T ≈ (4.70298 | unter −10³⁰⁸) (lokales Minimum)',
                'Hochpunkt: H_2 ≈ (7.83831 | über 10³⁰⁸) (lokales Maximum)',
                'Wendepunkt: W_2 ≈ (4.69358 | unter −10³⁰⁸) (Steigung unter −10³⁰⁸)',
            ]),
        );
    });

    it('verliert auch keinen Wert, bei dem erst x·f′(x) überläuft', () => {
        const inflection = examine('x^200·sin(x)', 34, 35).inflections.find(
            ({ x }) => Math.abs(x.value - 34.217) < 0.001,
        );
        expect((inflection?.y.value ?? NaN) / 2.356e306).toBeCloseTo(1, 3);
    });

    // Dort sind f und f′ zu groß für Gleitkommazahlen, und an der gerundeten Stelle bleibt ein Rest.
    it.each([
        ['abs(e^x-x^150)', 1000, 1100],
        ['(x^60-2^x)²', 500, 600],
        ['10^330·(x³-x-1)²', 1, 2],
    ])('lässt die Berührstelle von %s auf der x-Achse', (source, from, to) => {
        const { zeros, extrema, range } = examine(source, from, to);
        expect(zeros).toHaveLength(1);
        const lowest = extrema.find(({ kind }) => kind === 'minimum');
        expect(lowest).toMatchObject({ y: { value: 0 }, isGlobal: true });
        expect(range?.parts[0]?.low.value?.value).toBe(0);
    });

    // Der Rest von u an der gerundeten Stelle ist hier größer als der Summand daneben.
    it.each([
        ['abs(e^x-x^9)+5', 25, 35, 5],
        ['(e^x-x^10)²+5', 30, 40, 5],
        ['√(e^x-x^7)+5', 15, 25, 5],
        ['ln(1+abs(e^x-x^10))+5', 30, 40, 5],
        ['100·(x³-x-1)^(1/5)+5', 1, 3, 5],
        ['20·(cos(x)-x)^(1/5)+1', 0, 1, 1],
        ['x+abs(e^x-x^9)', 25, 35, 30.867_266_6],
        ['(e^x-x^9)²/(1+x)+x', 25, 35, 30.867_266_6],
        // u steht auch als Summand da, und u = −2 liegt nur 31 Gleitkommazahlen neben u = 0.
        ['√(e^x-x^9)+e^x-x^9+5', 25, 35, 5],
        ['abs(e^x-x^9+3)+abs(e^x-x^9)', 25, 35, 3],
        ['(e^x-x^9)²+4·(e^x-x^9)+5', 25, 35, 1],
        ['(e^x-x^9)²-2·(e^x-x^9)+3', 25, 35, 2],
        ['(x^x-10^12)²-(x^x-10^12)/4+3', 9, 14, 2.984_375],
        // Zwei Tiefpunkte und die Spitze dazwischen haben dieselbe Gleitkommazahl.
        ['(abs(x^x-10^15)-3)²+1', 10, 16, 1],
        // Am Tiefpunkt geht die Steigung ins Unendliche, und die höhere Spitze liegt gleich daneben.
        ['√(abs(abs(x^x-10^15)-5))+1', 10, 16, 1],
        ['abs(abs(x^x-10^15)-5)^(1/3)+1', 10, 16, 1],
        ['(∛(abs(x^x-10^15))-1)²+3', 10, 16, 3],
        // Hier ragt der Knick zwischen den Tiefpunkten sogar über die Umgebung hinaus.
        ['(1/(1+abs(e^x-x^9))-1/2)²+7', 28, 33, 7],
        ['(1/(0.3+abs(10^14·(x³-x-1)))-1)⁴+7', 1, 2, 7],
    ])('nennt als kleinsten Wert von %s zwischen %d und %d die Zahl %d', (source, from, to, y) => {
        const { zeros, range } = examine(source, from, to);
        expect(zeros).toEqual([]);
        expect(range?.parts[0]?.low.value?.value).toBeCloseTo(y, 7);
    });

    it('erkennt auch dicht neben einem Knick, ob der Graph die x-Achse schneidet', () => {
        const contactsOf = (source: string): string[] =>
            examine(source, 28, 33).zeros.map(({ contact }) => contact);
        expect(contactsOf('abs(e^x-x^9)+2·(e^x-x^9)+3')).toEqual(['crosses']);
        // Zwei Nullstellen auf derselben Gleitkommazahl: Beide schneiden, zusammen berühren sie nur.
        expect(contactsOf('abs(e^x-x^9)-3')).toEqual(['open', 'open']);
    });

    // Mehrere Nullstellen und der Hochpunkt dazwischen fallen zu einem Tiefpunkt zusammen.
    it.each([
        ['((e^x-x^9)²-4)²', 28, 33],
        ['abs(abs(e^x-x^9)-2)', 28, 33],
        ['abs((2^x-x^8)²-1)', 40, 47],
        ['abs(√(abs(e^x-x^9))-1)', 28, 33],
        ['abs(abs(x^x-10^15)-2)', 10, 16],
    ])('zieht den Tiefpunkt von %s bis auf die x-Achse', (source, from, to) => {
        const { zeros, extrema, range } = examine(source, from, to);
        expect(zeros.map(({ contact }) => contact)).toEqual(['touches', 'touches']);
        expect(extrema.at(-1)).toMatchObject({ kind: 'minimum', y: { value: 0 }, isGlobal: true });
        expect(range?.parts[0]?.low.value?.value).toBe(0);
    });

    it('nennt die Höhe eines Wendepunkts, den keine Gleitkommazahl trifft', () => {
        const [inflection] = examine('arctan(x^x-10^15)+3', 10, 16).inflections;
        expect(inflection?.y.value).toBeCloseTo(3, 10);
    });

    it('lässt den Graphen von 10³⁰⁰·⁵√u auf der x-Achse beginnen', () => {
        const lines = reportDiscussion(examine('10^300·(x^5-x-1)^(1/5)', 1, 30))
            .flatMap(({ rows }) => rows)
            .map(rowToText);
        expect(lines).toContain(
            'Nullstelle: N ≈ (1.1673 | 0) (der Graph endet hier auf der x-Achse)',
        );
    });

    it('hält eine zu große Steigung nicht für eine senkrechte Tangente', () => {
        const steep = examine('e^(x²)·sin(x)', 27, 29).inflections;
        expect(steep.map(({ isVertical }) => isVertical)).toEqual(steep.map(() => false));
        expect(steep.length).toBeGreaterThan(0);
    });

    it.each([
        ['x^(1/x)', '1/10000', 0],
        ['x^(1/x²)', '1/100', 0],
        ['(1+1/x)^x', '5000', 2.718010050101854],
        ['1.05^x', '9999', 7.443914912789344e211],
        ['1.05^x', '20000', Infinity],
        ['1/x', '0', NaN],
        ['ln(x)^20000', '-1', NaN],
    ])('unterscheidet bei %s an der Stelle %s Überlauf und Lücke', (source, x, expected) => {
        const { value } = createPlotFunction(source).valueAt(fromTerm(parseConstant(x, 'x')));
        if (Number.isFinite(expected) && expected !== 0)
            expect(value / expected).toBeCloseTo(1, 13);
        else expect(value).toBe(expected);
    });
});

describe('Höhe eines Schnittpunkts', () => {
    // Eine Einheit der letzten Stelle von x ändert die steile Funktion hier um mehr als ihren Wert.
    it.each([
        ['x^x-10^20', '5', 1, 30, 5],
        ['e^x-x^10', 'x', 20, 50, 35.771_520_6],
        ['e^x-x^9', 'x', 20, 50, 30.867_266_7],
        ['e^x-x^150', 'x', 1000, 1100, 1042.390_835],
        ['(x³-x-1)·10^15', '3', 0, 2, 3],
        ['e^x-10^14', 'floor(x)', 20, 40, 32],
        ['abs(e^x-x^10)', 'x', 20, 50, 35.771_520_6],
        // An der Sprungstelle und der senkrechten Tangente hat die flachere keine Steigung.
        ['10^16·(x²-7)', 'floor(x²)', 1, 4, 7],
        ['10^16·(x^5-x-1)-3', '∛(x^5-x-1)-3', 0, 3, -2.999_99],
        // Beide sind steil; aus a = 5 + 2a folgt a = −5.
        ['x^x-10^20', '5+2·(x^x-10^20)', 10, 20, -5],
        ['10^16·(x³-x-1)', '5-10^16·(x³-x-1)', 1, 2, 2.5],
        ['e^x-x^8', '-3-(e^x-x^8)', 25, 28, -1.5],
        ['e^x-x^60', '-3-(e^x-x^60)', 349, 353, -1.5],
        ['e^x-x^150', 'x·(e^x-x^150)+x', 1040, 1044, -1.000_960_25],
        ['e^x-x^150', 'abs(sin(x))', 1041, 1043, 0.579_345_889],
        // Links der Stelle hat die Wurzel keinen Wert, und die gerundete liegt links davon.
        ['10^15·(e^x-x-2)+5', '√(e^x-x-2)+5', 0, 3, 5],
        // Hier ist die Differenz stark gekrümmt oder hat nur auf einer Seite von u = 0 eine Lösung.
        ['abs(x^x-10^12)+1', '(x^x-10^12)²+0.25', 11, 12, 2.5],
        ['abs(x^x-10^15)', 'x^x-10^15+2', 10, 16, 1],
        // Die Schnittpunkte liegen weit unter einer Gleitkommazahl neben dem Knick oder Rand bei u = 0.
        ['abs(x³-x-1)^(1/9)', 'x/100', 1, 2, 0.013_247_18],
        ['(e^x-x^12)²', 'x', 40, 48, 45.923_802_7],
        ['(x^x-10^20)²+5', 'x', 10, 20, 16.446_407_5],
        ['√(x^x-10^20)+5', 'x', 10, 20, 16.446_407_5],
        ['ln(x^x-10^20)', 'x', 10, 20, 16.446_407_5],
        ['√(x³-x-1)', 'x/10^9', 1, 2, 1.324_717_96e-9],
        // Diese Spitze ist schmaler als der Abstand zweier Gleitkommazahlen.
        ['e^(-abs(2^x-x^10))', '1/x', 50, 65, 0.017_015_454],
    ])('von %s und %s hängt nicht an der Rundung', (steep, flat, from, to, expected) => {
        const [f, g] = [createPlotFunction(steep), createPlotFunction(flat)];
        for (const pair of [
            [f, g],
            [g, f],
        ] as const) {
            const points = intersect(...pair, { from, to });
            expect(points).not.toEqual([]);
            for (const { y } of points ?? [{ y: { value: NaN } }]) {
                expect(y.value / expected).toBeCloseTo(1, 5);
            }
        }
    });
});

// Beide Schnittpunkte liegen weniger als eine Gleitkommazahl neben dem Pol.
it.each(['10^16·(x³-x-1)', '10^12·(x³-x-1)'])(
    'findet neben dem Pol die Höhen ±1 für u = %s',
    (u) => {
        const points = intersect(createPlotFunction(`1/(${u})`), createPlotFunction(u), {
            from: 1,
            to: 2,
        });
        expect(points).not.toEqual([]);
        for (const { y } of points ?? []) expect(Math.abs(y.value)).toBeCloseTo(1, 9);
    },
);

describe('Schnittpunkte auf der x-Achse', () => {
    // Beide Funktionen haben dort dieselbe Nullstelle; ein Rest neben der Stelle ist kein Wert.
    it.each([
        ['(x³-x-1)²', '(x³-x-1)²·(x³-x)', 1, 2],
        ['sin(cos(x)-x)', 'cos(x)-x', 0, 1],
        ['(x³-x-1)^(1/5)', '(x³-x-1)^(1/5)+x³-x-1', 1, 2],
        ['arctan(e^x-x^7)', 'e^x-x^7', 18, 25],
        ['√(cos(x)-x)', 'cos(x)-x', 0.7, 1],
    ])('von %s und %s haben genau die Höhe 0', (a, b, from, to) => {
        for (const pair of [
            [a, b],
            [b, a],
        ] as const) {
            const [f, g] = [createPlotFunction(pair[0]), createPlotFunction(pair[1])];
            const heights = intersect(f, g, { from, to })?.map(({ y }) => y.value);
            expect(new Set(heights)).toEqual(new Set([0]));
        }
    });
});

describe('Zahlen, die in Zwischenschritten zu groß werden', () => {
    it('lassen offen, wo eine Umkehrung den Zahlenbereich verlässt', () => {
        // Ei hat bei 0,3725 eine Nullstelle; x = 0,3725^5000 hat über 2000 Nullen nach dem Komma.
        const result = examine('Ei(x^(1/5000))', 0, 3);
        expect(result.zeros).toEqual([]);
        expect(result.open).toContain('zeros');
    });

    it('verhindern keine Diskussion von (1 + x/5000)^5000', () => {
        const { behaviour, isExact } = examine('(1+x/5000)^5000', -10, 10);
        expect(isExact).toBe(true);
        expect(behaviour).toEqual({
            left: { type: 'infinite', sign: 1 },
            right: { type: 'infinite', sign: 1 },
        });
    });

    it('machen aus sin(1E9000·x) keinen einzelnen Punkt', () => {
        const { isExact, isIncomplete, singularities } = examine('sin(1E9000·x)');
        expect({ isExact, isIncomplete, singularities }).toEqual({
            isExact: true,
            isIncomplete: true,
            singularities: [],
        });
    });

    it('verhindern keine Diskussion von ln(1E5000·x)', () => {
        const result = examine('ln(1E5000·x)', 0, 5);
        expect(result.isExact).toBe(true);
        expect(result.zeros.map(({ x }) => x.exact?.key)).toEqual([
            parseConstant('1E-5000', 'x').key,
        ]);
        // 5000·ln 10 + ln 5
        expect(result.range?.parts.at(-1)?.high.value?.value).toBeCloseTo(11514.534902882662, 8);
        // Beim Arkustangens steht das Quadrat des Arguments selbst in der Ableitung.
        expect(() => createPlotFunction('arctan(1E5000·x)')).toThrow('Zahl zu groß');
    });
});

describe('riesige Exponenten', () => {
    const linesOf = (source: string, from = -2, to = 2): string[] =>
        reportDiscussion(examine(source, from, to)).flatMap(({ rows, empty }) =>
            rows.length === 0 ? [empty] : rows.map(rowToText),
        );

    it.each([
        ['x^200!', 'berührt die x-Achse'],
        ['x^(200!+1)', 'schneidet die x-Achse'],
        // Als Gleitkommazahl wäre 2⁶⁰ + 1 gerade.
        ['x^(2^60+1)', 'schneidet die x-Achse'],
        ['x^1000', '1000-fach, berührt die x-Achse'],
    ])('nennen bei %s, wie der Graph die Achse erreicht: %s', (source, contact) => {
        expect(linesOf(source)).toContain(`Nullstelle: N(0 | 0) (${contact})`);
    });

    it('heißen nicht „nirgends definiert“, wo sich nur kein Wert ausrechnen lässt', () => {
        const lines = linesOf('1/x^(1E309)', 2, 5);
        expect(lines).toContain('Werte im Intervall: nicht bestimmbar');
        expect(lines.join()).not.toContain('nirgends definiert');
        expect(linesOf('1/x^(1E309)')).toContain('Werte im Intervall: mindestens [1; ∞)');
        // Weit links ist der Wert nur gerundet null.
        expect(linesOf('2^(x^9)', -10, 10)).toContain(
            'Werte im Intervall: mindestens [1; über 10³⁰⁸]',
        );
        expect(linesOf('1/√(-x²)')).toContain(
            'Werte im Intervall: leer: im Intervall nirgends definiert',
        );
    });
});

describe('exakte Kurvendiskussion', () => {
    it('untersucht ein Polynom vollständig', () => {
        const result = examine('x³-3x', -3, 3);
        expect(result.zeros.map(({ x }) => show(x))).toEqual(['−√(3)', '0', '√(3)']);
        expect(result.zeros.map(({ multiplicity }) => multiplicity)).toEqual([1, 1, 1]);
        expect(points(result.extrema)).toEqual(['(−1|2)', '(1|−2)']);
        expect(result.extrema.map(({ kind }) => kind)).toEqual(['maximum', 'minimum']);
        expect(points(result.inflections)).toEqual(['(0|0)']);
        expect(show(result.inflections[0]?.slope ?? { value: 0, exact: null })).toBe('−3');
        expect(sections(result.trends)).toEqual(['rising −3…−1', 'falling −1…1', 'rising 1…3']);
        expect(sections(result.bends)).toEqual(['concave −3…0', 'convex 0…3']);
        expect(result.symmetry).toBe('odd');
        expect(range(result)).toBe('[−18; 18]');
        expect(result.asymptotes).toEqual([]);
        expect(result.isExact).toBe(true);
    });

    it('bestimmt Vielfachheiten', () => {
        const { zeros } = examine('(x-1)³·(x+2)²·x^4');
        expect(zeros.map(({ x, multiplicity }) => [show(x), multiplicity])).toEqual([
            ['−2', 2],
            ['0', 4],
            ['1', 3],
        ]);
        expect(zeros.map(({ changesSign }) => changesSign)).toEqual([false, false, true]);
    });

    // An Stellen wie ln(3)/ln(2) bleibt die exakte Rechnung stecken, obwohl f′ dort nicht null ist.
    it.each<[string, readonly (number | null)[]]>([
        ['2^x-3', [1]],
        ['cosh(x)-2', [1, 1]],
        ['sinh(x)-1', [1]],
        ['(2^x-3)²', [2]],
        ['(2^x-3)·(x-1)', [1, 1]],
        ['ln(x)²-2', [1, 1]],
    ])('bestimmt sie bei %s auch an transzendenten Stellen', (source, expected) => {
        const { zeros } = examine(source);
        expect(zeros.map(({ multiplicity }) => multiplicity)).toEqual(expected);
    });

    it.each([
        ['ln(sin(x))', '2·π', null],
        ['ln(cos(x))', '2·π', 'even'],
        ['ln(tan(x))', 'π', null],
        ['sin(x)·ln(sin(x))', '2·π', null],
        ['cos(x)·2^√2', '2·π', 'even'],
        ['2^√2·x', null, 'odd'],
        ['2^(x+π)', null, null],
        ['x+π^π', null, null],
        ['x^5000000000', null, 'even'],
        // Vor der Wurzel steht das Vorzeichen des Kosinus.
        ['x-1+cos(x)·√(1+tan(x)²)', null, null],
        ['sin(x)·√(1+tan(x)²)-tan(x)', '2·π', 'odd'],
    ])('%s hat die Periode %s und die Symmetrie %s', (source, period, symmetry) => {
        const result = examine(source, -5, 5);
        expect(result.period === null ? null : formatTerm(result.period)).toBe(period);
        expect(result.symmetry).toBe(symmetry);
    });

    it('findet Wendepunkte des Kotangens und glatte Maxima von ln|sin x|', () => {
        const cotangent = examine('cot(x)', 0.5, 3);
        expect(points(cotangent.inflections)).toEqual(['(π/2|0)']);
        const [maximum] = examine('ln|sin(x)|', 0.5, 3).extrema;
        expect(maximum).toMatchObject({ kind: 'maximum', isKink: false });
    });

    it('nimmt bei x^√2 die Stelle 0 in den Definitionsbereich auf', () => {
        const result = examine('x^√2', 0, 4);
        expect(result.behaviour?.right).toEqual({ type: 'infinite', sign: 1 });
        expect(range(result)).toBe('[0; 4^(√(2))]');
        expect(result.zeros.map(({ x }) => show(x))).toEqual(['0']);
    });

    it('unterscheidet Sattelpunkt und flaches Extremum', () => {
        const cubic = examine('x³');
        expect(cubic.extrema).toEqual([]);
        expect(cubic.inflections[0]?.isSaddle).toBe(true);
        expect(sections(cubic.trends)).toEqual(['rising −10…10']);
        const quartic = examine('x^4');
        expect(points(quartic.extrema)).toEqual(['(0|0)']);
        expect(quartic.inflections).toEqual([]);
    });

    // An diesen Stellen lässt sich f′ = 0 nicht exakt nachrechnen.
    it.each<[string, readonly string[]]>([
        ['(2^x-3)³', ['Wendepunkt', 'Sattelpunkt']],
        ['(cosh(x)-2)³', ['Sattelpunkt', 'Wendepunkt', 'Wendepunkt', 'Sattelpunkt']],
        ['(5^x-4)^5', ['Wendepunkt', 'Sattelpunkt']],
        ['(2^x-3)³·x', ['Wendepunkt', 'Wendepunkt', 'Sattelpunkt']],
        ['(10^x-50)³+1', ['Wendepunkt', 'Sattelpunkt']],
        ['x³-3x', ['Wendepunkt']],
        ['x³-x/10^20', ['Wendepunkt']],
    ])('nennt die Wendepunkte von %s der Reihe nach %j', (source, expected) => {
        const labels = reportDiscussion(examine(source, -5, 8)).flatMap(({ title, rows }) =>
            title === 'Wendepunkte' ? rows.map(({ label }) => label) : [],
        );
        expect(labels).toEqual(expected);
    });

    it.each([
        ['x²/(x-1)', ['x + 1 both'], 'pole 1 −∞ ∞'],
        ['(x³+1)/x', ['x^2 both'], 'pole 0 −∞ ∞'],
        ['1/x²', ['0 both'], 'pole 0 ∞ ∞'],
        ['1/x^8', ['0 both'], 'pole 0 ∞ ∞'],
        ['1/(x^5-x-1)²', ['0 both'], 'pole ~1.1673 ∞ ∞'],
        ['sin(x)/(x-π)', ['0 both'], 'gap π −1 −1'],
        ['e^(1/x)', ['1 both'], 'pole 0 0 ∞'],
        ['atan(1/x)', ['0 both'], 'jump 0 −π/2 π/2'],
        ['(x²-1)/(x-1)', [], 'gap 1 2 2'],
        ['sin(x)/x', ['0 both'], 'gap 0 1 1'],
        ['ln(x)', [], 'pole 0 undefined −∞'],
        ['√(x)', [], 'edge 0 undefined 0'],
        ['1/(1+e^x)', ['1 left', '0 right'], ''],
        ['√(x²+1)', ['−x left', 'x right'], ''],
    ])('%s: Asymptoten und Lücken', (source, asymptotes, singularity) => {
        const result = examine(source);
        expect(result.asymptotes.map(({ term, side }) => `${formatTerm(term)} ${side}`)).toEqual(
            asymptotes,
        );
        const [first] = result.singularities;
        const written =
            first === undefined
                ? ''
                : `${first.kind} ${show(first.x)} ${edge(first.below)} ${edge(first.above)}`;
        expect(written).toBe(singularity);
    });

    it('erkennt Knicke als Extrema, aber nicht als Wendepunkte', () => {
        const result = examine('|x²-4|');
        expect(points(result.extrema)).toEqual(['(−2|0)', '(0|4)', '(2|0)']);
        expect(result.extrema.map(({ isKink }) => isKink)).toEqual([true, false, true]);
        expect(result.extrema.map(({ isGlobal }) => isGlobal)).toEqual([true, false, true]);
        expect(result.inflections).toEqual([]);
        expect(result.symmetry).toBe('even');
    });

    it('beweist Perioden und findet die kleinste', () => {
        const periodOf = (source: string): string | null => {
            const { period } = examine(source, -4, 4);
            return period === null ? null : formatTerm(period);
        };
        expect(periodOf('sin(x)²')).toBe('π');
        expect(periodOf('sin(2x)+cos(3x)')).toBe('2·π');
        expect(periodOf('tan(x)')).toBe('π');
        expect(periodOf('cos(-π·x)')).toBe('2');
        // sin x ≠ 0 und cos x ≠ 0 wiederholen sich nach π/2 nur gemeinsam.
        expect(periodOf('|ln(|tan(x)|)|')).toBe('π/2');
        // |tan 3x| ≠ 1 steht nach π/6 anders da; bewiesen ist die doppelte Periode.
        expect(periodOf('1/|ln(|tan(3x)|)|')).toBe('π/3');
        expect(periodOf('√(ln(|tan(x)|)²)·x/x')).toBeNull();
        expect(periodOf('x·sin(x)')).toBeNull();
        expect(periodOf('sin(x)+sin(√2·x)')).toBeNull();
        expect(periodOf('sin(x²)')).toBeNull();
    });

    it('errät exakte Stellen und beweist sie durch Einsetzen', () => {
        const zeros = examine('sin(2x)+cos(3x)', 0, 3).zeros.map(({ x }) => show(x));
        expect(zeros).toEqual(['(3·π)/10', 'π/2', '(7·π)/10']);
        expect(points(examine('x²·ln(|x|)').extrema)[1]).toBe('(1/√(e)|−1/(2·e))');
        expect(points(examine('(x³+1)/x').extrema)).toEqual(['(2^(2/3)/2|(3·2^(1/3))/2)']);
        expect(show(examine('cos(x)-x').zeros[0]?.x ?? { value: 0, exact: null })).toBe(
            '~0.739085',
        );
    });

    it('verlangt für Symmetrie einen symmetrischen Definitionsbereich', () => {
        expect(examine('x·(x-1)/(x-1)').symmetry).toBeNull();
        expect(examine('x³/(x²-1)').symmetry).toBe('odd');
        expect(examine('√(x)²').symmetry).toBeNull();
        expect(examine('5').symmetry).toBe('even');
    });

    it('gibt den Wertebereich mit offenen und geschlossenen Enden an', () => {
        expect(range(examine('ln(x)/x'))).toBe('(∞; 1/e]');
        expect(range(examine('atan(1/x)'))).toBe('(−π/2; −arctan(1/10)] ∪ [arctan(1/10); π/2)');
        expect(range(examine('√(x²-4)'))).toBe('[0; 4·√(6)]');
        expect(range(examine('ln(x)', -5, -1))).toBe('–');
        expect(range(examine('5'))).toBe('[5; 5]');
    });

    it('gibt bei zu vielen Stellen auf, statt eine Auswahl zu zeigen', () => {
        const result = examine('sin(50x)');
        expect(result.isIncomplete).toBe(true);
        expect(result.zeros).toEqual([]);
        expect(result.range).toBeNull();
        expect(result.symmetry).toBe('odd');
        expect(reportDiscussion(result)[0]?.rows[0]?.label).toBe('Zu viele Stellen');
    });

    it('findet bei Polynomen mit bekannten Nullstellen genau diese', async () => {
        const root = fc.integer({ min: -6, max: 6 });
        await fc.assert(
            fc.property(fc.uniqueArray(root, { minLength: 1, maxLength: 4 }), (roots) => {
                const source = roots.map((value) => `(x-(${value}))`).join('·');
                const result = examine(source);
                const sorted = roots.toSorted((a, b) => a - b);
                expect(result.zeros.map(({ x }) => x.value)).toEqual(sorted);
                // Zwischen einfachen Nullstellen liegt nach dem Satz von Rolle genau ein Extremum.
                expect(result.extrema).toHaveLength(roots.length - 1);
                expect(result.trends).toHaveLength(roots.length);
            }),
            { numRuns: 25 },
        );
    });
});

describe('Vollständigkeit der Kurvendiskussion', () => {
    const zerosOf = (source: string, from: number, to: number): string[] =>
        examine(source, from, to).zeros.map(({ x }) => show(x));
    const kindsOf = (source: string, from: number, to: number): string[] =>
        examine(source, from, to).singularities.map(({ x, kind }) => `${kind} ${show(x)}`);
    const textOf = (source: string, from: number, to: number): string =>
        reportDiscussion(examine(source, from, to))
            .flatMap(({ title, rows, empty }) =>
                rows.length === 0 ? [`${title}: ${empty}`] : rows.map(rowToText),
            )
            .join('\n');

    it.each<[string, number, number, readonly string[]]>([
        ['x³-√2·x', -5, 5, ['−2^(1/4)', '0', '2^(1/4)']],
        ['x³-πx+1', -3, 3, ['~-1.91416', '~0.32972', '~1.58444']],
        ['x^15-x', -2, 2, ['−1', '0', '1']],
        ['x^16-3x+1', -2, 2, ['~0.333333', '~1.0489']],
        ['x+sin(x)', 0, 5, ['0']],
        ['ln(x)-x/e', -10, 10, ['e']],
        ['ln(x)-x+1', -5, 8, ['1']],
        ['e^x-x-1', -1.1, 2, ['0']],
        ['|x|-x', -10, 1, []],
        ['|x-1|+|x+1|-2', -20, 20, []],
    ])('%s auf [%d; %d] hat die Nullstellen %j', (source, from, to, expected) => {
        expect(zerosOf(source, from, to)).toEqual(expected);
        expect(examine(source, from, to).open).toEqual([]);
    });

    it.each<[string, number, number, readonly string[]]>([
        ['1/(x³-√2·x)', -5, 5, ['pole −2^(1/4)', 'pole 0', 'pole 2^(1/4)']],
        ['1/(x^4-√3·x³+0.5)', -2, 3, ['pole ~0.817767', 'pole ~1.61288']],
        ['1/(x^16-1)', -3, 3, ['pole −1', 'pole 1']],
        ['1/(ln(x)-x/e)', 0.1, 10, ['pole e']],
        ['1/(x+sin(x))', 0, 5, ['pole 0']],
    ])('%s auf [%d; %d]: %j', (source, from, to, expected) => {
        expect(kindsOf(source, from, to)).toEqual(expected);
    });

    it('schreibt Definitionslücken auch bei irrationalen Koeffizienten aus', () => {
        expect(textOf('1/(x³-√2·x)', -5, 5)).toContain(
            'Definitionsbereich: x ≠ −2^(1/4), x ≠ 0, x ≠ 2^(1/4)',
        );
        expect(textOf('1/(x^4-√3·x³+0.5)', -2, 3)).not.toContain('x ∈ ℝ');
    });

    it('findet alle Extrema von cos(3 − x + x³)', () => {
        const extrema = examine('cos(3-x+x³)', -3, 3).extrema.map(({ x }) => x.value);
        // Dort ist x³ − x + 3 ein Vielfaches von π.
        for (const expected of [-0.9198, -0.1446]) {
            expect(Math.min(...extrema.map((x) => Math.abs(x - expected)))).toBeLessThan(1e-3);
        }
    });

    it.each(['atan(x)·ln(x+1)', '1/(1+e^(1/x))', 'x²·ln(|x|)', '(e^x-1)/(e^x+1)·x'])(
        'beweist auch an Polen und Rändern, dass bei %s nichts fehlt',
        (source) => {
            expect(examine(source).open).toEqual([]);
        },
    );

    it('beschreibt stückweise lineare Funktionen, statt aufzugeben', () => {
        const result = examine('|x-1|+|x+1|', -3, 3);
        expect(result.isIncomplete).toBe(false);
        expect(sections(result.trends)).toEqual(['falling −3…−1', 'constant −1…1', 'rising 1…3']);
        expect(examine('|x|-x', -10, 10).zeroRanges).toHaveLength(1);
        expect(examine('atan(tan(x))', -4, 4).isIncomplete).toBe(false);
    });

    it('erkennt ausmultiplizierte Quadrate unter der Wurzel', () => {
        const result = examine('√(x²+2x+1)-x', -10, 10);
        expect(sections(result.trends)).toEqual(['falling −10…−1', 'constant −1…10']);
        expect(result.open).toEqual([]);
        const quartic = examine('√(x^4-2x²+1)', -3, 3);
        expect(quartic.zeros.map(({ x }) => show(x))).toEqual(['−1', '1']);
        expect(quartic.extrema.map(({ x }) => show(x))).toEqual(['−1', '0', '1']);
    });

    it('findet Nullstellen, die gerundet auf den Rand des Definitionsbereichs fallen', () => {
        const { zeros } = examine('ln(x+7)-6x');
        expect(zeros.map(({ x }) => show(x))).toEqual(['~-7', '~0.332042']);
        expect(zeros.map(({ changesSign }) => changesSign)).toEqual([true, true]);
        expect(textOf('ln(x+7)-6x', -10, 10)).toContain(
            'schneidet die x-Achse dicht neben dieser Stelle',
        );
        const shared = intersect(createPlotFunction('ln(x+7)'), createPlotFunction('6x'), {
            from: -10,
            to: 10,
        });
        expect(shared?.map(({ x }) => show(x))).toEqual(['~-7', '~0.332042']);
        // Eine Lücke bleibt eine Lücke.
        expect(zerosOf('sin(4x)/cos(2x)', 0.1, 1)).toEqual([]);
    });

    it('nennt Extremstellen als Bruchteile von π', () => {
        const { extrema } = examine('sin(x)·cos(x)·cos(2x)', 0, 3);
        expect(extrema.map(({ x }) => show(x))).toEqual(['π/8', '(3·π)/8', '(5·π)/8', '(7·π)/8']);
    });

    it.each([
        ['sin(x)²+cos(x)²', '1'],
        ['cos(x)²-sin(x)²-cos(2x)+3', '3'],
    ])('erkennt, dass %s überall gleich %s ist', (source, expected) => {
        const text = textOf(source, -5, 5);
        expect(text).toContain(`x → ∞: f(x) → ${expected}`);
        expect(text).not.toContain('kein Grenzwert');
    });

    it('hält dichte Schwingungen nicht für einen glatten Verlauf', () => {
        expect(examine('sin(377x)·x+1').isIncomplete).toBe(true);
        expect(examine('e^(-x²)·sin(377x)+0.1').isIncomplete).toBe(true);
        expect(examine('floor(x)', -1000, 1000).isIncomplete).toBe(true);
        expect(examine('floor(x)', -40, 40).singularities).toHaveLength(81);
    });

    it('behauptet neben einer Häufung keinen Verlauf', () => {
        const result = examine('x²·sin(1/x)', 0, 1);
        expect(result.open).toEqual(['zeros', 'extrema', 'inflections']);
        // Zwischen 0 und dem ersten bekannten Extremum liegen unendlich viele weitere.
        expect(result.trends.every(({ from }) => from.value > 0)).toBe(true);
        const kinds = result.extrema.map(({ kind, y }) => (kind === 'maximum') === y.value > 0);
        expect(kinds.every(Boolean)).toBe(true);
        const text = textOf('x²·sin(1/x)', 0, 1);
        expect(text).toContain(
            'Numerisch gesucht: Weitere Stellen sind möglich: Nullstellen, Extrempunkte, Wendepunkte.',
        );
    });

    it('schreibt „gefunden“, solange nichts bewiesen ist', () => {
        const open: Discussion = {
            ...examine('x²+1'),
            extrema: [],
            singularities: [],
            open: ['zeros', 'extrema', 'inflections', 'singularities'],
        };
        const lines = reportDiscussion(open).map(({ empty }) => empty);
        expect(lines).toContain('Keine Nullstellen gefunden (numerisch gesucht).');
        expect(lines).toContain('Keine Extrempunkte gefunden (numerisch gesucht).');
        expect(lines).toContain('Keine Wendepunkte gefunden (numerisch gesucht).');
        expect(lines).toContain('Keine Unstetigkeit gefunden (numerisch gesucht).');
    });

    it('hält eine Berührung, die keine ist, nicht für eine Nullstelle', () => {
        // sin x erreicht 1 + e^x nirgends, kommt der Kurve aber beliebig nah.
        expect(examine('sin(x)-1-e^x', -300, 0).zeros).toEqual([]);
        expect(examine('sin(x)-e^(-x²)-1', -20, 20).zeros).toEqual([]);
        const [wave, bent] = ['sin(x)', '1+e^x'].map((source) => createPlotFunction(source));
        if (wave === undefined || bent === undefined) throw new Error('keine Funktion');
        expect(intersect(wave, bent, { from: -300, to: 0 })).toEqual([]);
    });

    it.each([
        ['√(x²·(x-1))', '0; 1'],
        ['√((x-2)²·(x-5))', '2; 5'],
        ['√(x²·(x-1))-x', '0; 2'],
        ['(x²·(x-1))^(1/4)-x', '0'],
        ['√(x²·(x-1))+1', ''],
        ['√(x²·(x-1))+√(x²·(x-2))', '0'],
        // Hier ist 1/7 der Rand des Definitionsbereichs.
        ['√(x²-1/49)+√(x+1)-√(8/7)', '~-0.992442; ~-0.246681; ~0.142857'],
    ])('findet bei %s auch einzelne Punkte und Ränder: %s', (source, expected) => {
        const { zeros, open } = examine(source, -5, 5);
        expect(zeros.map(({ x }) => show(x)).join('; ')).toBe(expected);
        expect(open).toEqual([]);
        const [f, axis] = [source, '0'].map((text) => createPlotFunction(text));
        if (f === undefined || axis === undefined) throw new Error('keine Funktion');
        const shared = intersect(f, axis, { from: -5, to: 5 });
        expect(shared?.map(({ x }) => show(x)).join('; ')).toBe(expected);
    });

    it.each<[string, readonly string[]]>([
        ['√(x²·(x-1))', ['point 0 0', 'edge 1 0']],
        ['√((x-1)²·(x-2))+x', ['point 1 1', 'edge 2 2']],
        ['√(sin(x)²·(x-4))+cos(x)', ['point −π −1', 'point 0 1', 'point π −1', 'edge 4 cos(4)']],
        ['arcsin(1+x²)', ['point 0 π/2']],
    ])('nennt einzelne Punkte von %s mit ihrem Wert: %j', (source, expected) => {
        const { singularities, open } = examine(source, -5, 5);
        expect(
            singularities.map(({ x, kind, own }) => `${kind} ${show(x)} ${own && show(own)}`),
        ).toEqual(expected);
        expect(open).not.toContain('singularities');
    });

    it.each(['√((2^x-3)²·(x-3))+1', '√((x³+x-1)²·(x-2))+1'])(
        'sagt bei %s, dass ein einzelner Punkt fehlen kann',
        (source) => {
            const { singularities, open } = examine(source, -5, 5);
            expect(singularities.map(({ kind }) => kind)).toEqual(['edge']);
            expect(open).toContain('singularities');
        },
    );

    it.each([
        ['√(x)+√(x+2)+√(x+3)-√2-√3', '0'],
        ['√(π·x+x+3)', '−3/(π + 1)'],
        ['√(e^x-x-2)', '~-1.84141; ~1.14619'],
        ['√(ln(x)-0.3x)', '~1.63134'],
        ['(sin(x)-x+0.7)^(2/3)', '~1.69259'],
        ['√(x²-e·x-1)', 'e/2 − √(e^2 + 4)/2; √(e^2 + 4)/2 + e/2'],
    ])('findet bei %s die Nullstellen am Rand des Definitionsbereichs: %s', (source, expected) => {
        const { zeros, open } = examine(source, -4, 5);
        expect(zeros.map(({ x }) => show(x)).join('; ')).toBe(expected);
        expect(zeros.every(({ contact }) => contact === 'ends')).toBe(true);
        expect(open).toEqual([]);
        const [f, line] = [`${source}+x`, 'x'].map((text) => createPlotFunction(text));
        if (f === undefined || line === undefined) throw new Error('keine Funktion');
        expect(intersect(f, line, { from: -4, to: 5 })).toHaveLength(zeros.length);
    });

    it('schneidet deckungsgleiche Abschnitte nicht in einzelne Punkte', () => {
        const shared = (a: string, b: string) =>
            intersect(createPlotFunction(a), createPlotFunction(b), { from: -20, to: 20 });
        expect(shared('|x-1|+|x+1|', '2')).toBeNull();
        expect(shared('√(x)', 'x²')?.map(({ x }) => show(x))).toEqual(['0', '1']);
        expect(shared('x³-3x', '√2')).toHaveLength(3);
        expect(shared('e^x', 'x+1')?.map(({ x }) => show(x))).toEqual(['0']);
        expect(shared('x^15', 'x')?.map(({ x }) => show(x))).toEqual(['−1', '0', '1']);
    });
});

describe('numerische Kurvendiskussion', () => {
    it('findet Sprünge und Abschnitte von floor', () => {
        const result = examine('floor(x/3)', -4, 4);
        expect(result.isExact).toBe(false);
        expect(result.singularities.map(({ x, kind }) => `${kind} ${show(x)}`)).toEqual([
            'jump ~-3',
            'jump ~0',
            'jump ~3',
        ]);
        expect(result.zeros).toEqual([]);
        expect(result.zeroRanges.map(({ from, to }) => [from.value, to.value])).toEqual([[0, 3]]);
        expect(result.trends.every(({ direction }) => direction === 'constant')).toBe(true);
    });

    it('findet Nullstellen an Sprüngen und einseitige Grenzwerte', () => {
        const result = examine('x mod 3', -1, 4);
        expect(result.zeros.map(({ x }) => x.value)).toEqual([0, 3]);
        expect(result.singularities.map(({ below, above }) => [edge(below), edge(above)])).toEqual([
            ['~3', '~0'],
            ['~3', '~0'],
        ]);
        expect(examine('100·sign(x-0.01)', -5, 5).singularities[0]?.kind).toBe('jump');
    });

    it('findet Knicke, Extrema und Schnitt mit der x-Achse', () => {
        const maximum = examine('max(x; x²)-1', -5, 5);
        expect(maximum.zeros.map(({ x }) => x.value)).toEqual([-1, 1]);
        expect(points(maximum.extrema)).toEqual(['(~0|~-1)']);
        expect(maximum.extrema[0]?.isKink).toBe(true);
        const wave = examine('sin(x)·sign(2)', -4, 4);
        expect(wave.extrema.map(({ kind }) => kind)).toEqual(['minimum', 'maximum']);
        expect(wave.extrema[1]?.x.value).toBeCloseTo(Math.PI / 2, 5);
        const capped = examine('min(x²; 4)');
        expect(capped.trends.map(({ direction }) => direction)).toEqual([
            'constant',
            'falling',
            'rising',
            'constant',
        ]);
        expect(range(capped)).toBe('[~0; ~4]');
    });

    it('erkennt Ränder des Definitionsbereichs und Pole', () => {
        expect(examine('max(0; ln(x))').singularities[0]?.kind).toBe('edge');
        const pole = examine('sign(1)/x', -4, 5);
        expect(pole.singularities.map(({ x, kind }) => [kind, x.value])).toEqual([['pole', 0]]);
        expect(pole.zeros).toEqual([]);
    });
});

describe('intersect', () => {
    const between = (a: string, b: string) =>
        intersect(createPlotFunction(a), createPlotFunction(b), { from: -5, to: 5 });

    it('findet Schnittpunkte exakt oder numerisch', () => {
        expect(points(between('sin(x)', 'cos(x)') ?? [])).toEqual([
            '(−(3·π)/4|−√(2)/2)',
            '(π/4|√(2)/2)',
            '(5·π)/4|−√(2)/2)'.replace('(5', '((5'),
        ]);
        expect(points(between('x²', 'x+2') ?? [])).toEqual(['(−1|1)', '(2|4)']);
        expect(points(between('max(x; 0)', '2') ?? [])).toEqual(['(~2|~2)']);
        expect(between('1/x', '1/x²')?.map(({ x }) => x.value)).toEqual([1]);
    });

    it('meldet deckungsgleiche und zu oft geschnittene Kurven', () => {
        expect(between('(x+1)²', 'x²+2x+1')).toBeNull();
        expect(between('sin(99x)', '0')).toBeNull();
    });
});

describe('Bericht', () => {
    const linesOf = (source: string, from?: number, to?: number): string[] =>
        reportDiscussion(examine(source, from, to)).flatMap(({ title, rows, empty }) =>
            rows.length === 0 ? [`${title}: ${empty}`] : rows.map(rowToText),
        );

    it('fasst eine gebrochenrationale Funktion zusammen', () => {
        const lines = linesOf('(x²+1)/(x-1)', -6, 8);
        expect(lines).toContain('Definitionsbereich: x ≠ 1');
        expect(lines).toContain('Asymptote: y = x + 1');
        expect(lines).toContain('Nullstellen: Keine Nullstellen im Intervall.');
        expect(lines).toContain(
            'Werte im Intervall: (−∞; 2 − 2·√(2)] ∪ [2·√(2) + 2; ∞) ≈ (−∞; −0.828427] ∪ [4.82843; ∞)',
        );
        expect(lines.find((line) => line.startsWith('Hochpunkt'))).toMatch(
            /^Hochpunkt: H\(.+\) ≈ \(−0\.414214 \| −0\.828427\) \(lokales Maximum\)$/,
        );
        expect(lines).toContain(
            'Polstelle: x = 1: links −∞, rechts ∞ (Polstelle mit Vorzeichenwechsel)',
        );
    });

    it('nummeriert nur mehrere gleichartige Punkte', () => {
        const rows = reportDiscussion(examine('x²-2', -3, 3)).flatMap(({ rows: own }) => own);
        const contents = rows.filter(({ badge }) => badge !== null).map((r) => toText(r.content));
        expect(contents).toEqual(['N_1(−√(2) | 0)', 'N_2(√(2) | 0)', 'T(0 | −2)']);
    });

    it('beschreibt Symmetrie, Periode, Lücken und Grenzwerte', () => {
        const wave = linesOf('sin(x)', -4, 4);
        expect(wave).toContain('Symmetrie: punktsymmetrisch zum Ursprung');
        expect(wave).toContain('Periode: p = 2·π');
        expect(wave.some((line) => line.startsWith('x →'))).toBe(false);
        expect(linesOf('x²')).toContain('Symmetrie: achsensymmetrisch zur y-Achse');
        expect(linesOf('sin(x)/x').join('\n')).toContain('stetig ergänzbar mit 1');
        expect(linesOf('1/x²').join('\n')).toContain('ohne Vorzeichenwechsel');
        expect(linesOf('1/(1+e^x)')).toContain('Asymptote: y = 1 für x → −∞');
        expect(linesOf('ln(x)').join('\n')).toContain('x → −∞: nicht definiert');
        expect(linesOf('x³').join('\n')).toContain('Sattelpunkt');
        expect(linesOf('ln(x)', -5, -1)).toContain(
            'Werte im Intervall: leer: im Intervall nirgends definiert',
        );
    });

    it('nennt Einschränkungen', () => {
        const numeric = linesOf('floor(x)', -2, 2);
        expect(numeric[0]).toMatch(/^Numerisch: /);
        expect(numeric).toContain('Überall null: (0; 1)');
        expect(numeric.some((line) => line.startsWith('Wendepunkte'))).toBe(false);
        const open = linesOf('sin(1/x)');
        expect(open[0]).toMatch(/^Unvollständig: /);
        expect(open.join('\n')).toContain('kein Grenzwert gefunden');
    });

    it('schreibt Funktionen und Schnittpunkte', () => {
        expect(toText(writeFunction(createPlotFunction('x²'), 'f'))).toBe('f(x) = x^2');
        expect(toText(writeFunction(createPlotFunction('floor(x)'), 'f2'))).toBe(
            'f_2(x) = floor(x)',
        );
        const { rows } = reportIntersections([
            {
                names: ['f1', 'f2'],
                points: [{ x: { value: 1, exact: null }, y: { value: 2, exact: null } }],
            },
            { names: ['f1', 'f3'], points: null },
        ]);
        expect(rows.map(rowToText)).toEqual([
            'f₁ und f₂: Q(1 | 2)',
            'f₁ und f₃: mehr, als sich einzeln angeben lassen',
        ]);
    });
});
