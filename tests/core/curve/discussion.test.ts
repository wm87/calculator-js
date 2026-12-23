import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatTerm, toText } from '../../../src/core/calculus/notation.ts';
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
const range = ({ range: values }: Discussion): string => {
    if (values === null) return '–';
    const { low, high } = values;
    const [a, b] = [low.value, high.value].map((end) => (end === null ? '∞' : show(end)));
    return `${low.isAttained ? '[' : '('}${a}; ${b}${high.isAttained ? ']' : ')'}`;
};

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

    it('unterscheidet Sattelpunkt und flaches Extremum', () => {
        const cubic = examine('x³');
        expect(cubic.extrema).toEqual([]);
        expect(cubic.inflections[0]?.isSaddle).toBe(true);
        expect(sections(cubic.trends)).toEqual(['rising −10…10']);
        const quartic = examine('x^4');
        expect(points(quartic.extrema)).toEqual(['(0|0)']);
        expect(quartic.inflections).toEqual([]);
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
        expect(range(examine('atan(1/x)'))).toBe('(−π/2; π/2)');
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
        expect(lines).toContain('Werte im Intervall: (−∞; ∞)');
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
            'f1 und f2: Q(1 | 2)',
            'f1 und f3: mehr, als sich einzeln angeben lassen',
        ]);
    });
});
