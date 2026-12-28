import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { discuss } from '../../../src/core/curve/discussion.ts';
import { createPlotFunction } from '../../../src/core/curve/plot-function.ts';
import {
    abs,
    add,
    asin,
    atan,
    ceil,
    constant,
    cos,
    cubeRoot,
    divide,
    exp,
    floor,
    ln,
    max,
    min,
    modulo,
    multiply,
    raise,
    root,
    scale,
    sign,
    sin,
    subtract,
    x,
    type Measured,
} from './measured.ts';
import { problemsOf } from './oracle.ts';

/**
 * Jede Aussage der Kurvendiskussion wird für einige Hundert Funktionen an Tausenden von Stellen
 * nachgerechnet. Die Vergleichswerte kommen nicht aus dem Rechenkern.
 */

const c = constant;
const square = (u: Measured): Measured => raise(u, 2);
const cube = (u: Measured): Measured => raise(u, 3);

const INNER: readonly Measured[] = [
    x,
    subtract(square(x), c(2)),
    subtract(cube(x), x),
    add(square(x), c(1)),
    sin(x),
    cos(x),
    exp(x),
    add(scale(2, x), exp(x)),
    add(subtract(cube(x), scale(20, x)), c(1)),
    subtract(subtract(cube(x), x), c(1)),
    multiply(x, sin(x)),
    subtract(cos(x), x),
    divide(x, add(square(x), c(1))),
    subtract(c(3), square(x)),
    exp(scale(-1, square(x))),
    divide(c(1), x),
    subtract(abs(x), c(2)),
];

type Wrap = (u: Measured) => Measured;
const EXACT: Readonly<Record<string, Wrap>> = {
    u: (u) => u,
    '|u|': abs,
    '√u': root,
    'ln u': ln,
    '1/u': (u) => divide(c(1), u),
    'e^u': exp,
    'arctan u': atan,
    'u²': square,
    'u³': cube,
    'u·|u|': (u) => multiply(u, abs(u)),
    'sin u': sin,
    '√|u|': (u) => root(abs(u)),
    '|u|^(3/2)': (u) => raise(abs(u), 1.5, '3/2'),
    '1/u²': (u) => divide(c(1), square(u)),
    'e^(−u²)': (u) => exp(scale(-1, square(u))),
    'arcsin u': asin,
    'u·ln|u|': (u) => multiply(u, ln(abs(u))),
    '10⁻¹²·u': (u) => scale(1e-12, u),
    '10¹⁵·u': (u) => scale(1e15, u),
    'u/|u|': (u) => divide(u, abs(u)),
    'u + x': (u) => add(u, x),
    'u·x': (u) => multiply(u, x),
};
const NUMERIC: Readonly<Record<string, Wrap>> = {
    'max(u; 0)': (u) => max(u, c(0)),
    'min(u; 1)': (u) => min(u, c(1)),
    'floor(u)': floor,
    'ceil(u)': ceil,
    'sign(u)': sign,
    'u mod 2': (u) => modulo(u, 2),
    '∛u': cubeRoot,
    'u − floor(u)': (u) => subtract(u, floor(u)),
    'max(u; x)': (u) => max(u, x),
    'min(u; cos x)': (u) => min(u, cos(x)),
    'u·sign(x)': (u) => multiply(u, sign(x)),
    '10⁻⁹·max(u; 0)': (u) => scale(1e-9, max(u, c(0))),
};
const INTERVALS = [
    [-3, 3],
    [-10, 10],
    [0, 5],
    [-1, 7.3],
    [2, 9],
] as const;

/** Widersprüche zwischen Bericht und Nachrechnung, mit der Funktion davor */
function contradictions(measured: Measured, from: number, to: number): string[] {
    const discussion = discuss(createPlotFunction(measured.source), { from, to });
    return problemsOf(measured, discussion).map(
        (problem) => `${measured.source} auf [${from}; ${to}]: ${problem}`,
    );
}

function checkAll(wrap: Wrap, offset: number): string[] {
    return INNER.flatMap((inner, index) => {
        const [from, to] = INTERVALS[(offset * 7 + index * 3) % INTERVALS.length] ?? [0, 1];
        return contradictions(wrap(inner), from, to);
    });
}

describe('Kurvendiskussion gegen eine unabhängige Nachrechnung', () => {
    it.each(Object.entries(EXACT).map(([name, wrap], index) => ({ name, wrap, index })))(
        'stimmt für $name mit exakten Termen',
        ({ wrap, index }) => {
            expect(checkAll(wrap, index)).toEqual([]);
        },
        120_000,
    );

    it.each(Object.entries(NUMERIC).map(([name, wrap], index) => ({ name, wrap, index })))(
        'stimmt für $name auf dem Raster',
        ({ wrap, index }) => {
            expect(checkAll(wrap, index)).toEqual([]);
        },
        120_000,
    );

    // An einem Extremum am Rand oder in der Mitte nimmt f eine Stufe oft nur an dieser Stelle an.
    it.each([
        floor(cos(x)),
        add(floor(cos(x)), x),
        modulo(cos(x), 1),
        ceil(scale(-1, cos(x))),
        sign(subtract(c(1), cos(x))),
        floor(subtract(c(4), square(x))),
        floor(exp(scale(-1, square(x)))),
        modulo(divide(c(1), add(square(x), c(1))), 1),
        add(floor(subtract(scale(4, x), square(x))), x),
        floor(modulo(x, 24)),
        subtract(sin(x), floor(sin(x))),
    ])('kennt die einzelnen Werte von $source', (measured) => {
        const intervals = [
            [0, 5],
            [-5, 0],
            [0, 2],
            [-1, 1],
            [-3, 7],
        ] as const;
        expect(intervals.flatMap(([from, to]) => contradictions(measured, from, to))).toEqual([]);
    });

    it('hängt nicht von der Größenordnung der Werte und des Intervalls ab', async () => {
        // e^(−u²) und u⁻² erreichen von selbst Werte weit außerhalb jeder festen Schwelle.
        const shapes = [
            sin,
            cos,
            square,
            cube,
            exp,
            atan,
            abs,
            (u: Measured) => multiply(u, exp(u)),
        ];
        await fc.assert(
            fc.property(
                fc.constantFrom(...shapes),
                fc.integer({ min: -30, max: 30 }),
                fc.integer({ min: -8, max: 8 }),
                (shape, height, width) => {
                    const unit = Number(`1e${width}`);
                    const inner = divide(x, c(unit));
                    const measured = scale(Number(`1e${height}`), shape(inner));
                    expect(contradictions(measured, -3 * unit, 4 * unit)).toEqual([]);
                },
            ),
            { numRuns: 80, seed: 20_07 },
        );
    }, 120_000);
});

describe('Orakel', () => {
    const report = (source: string, from: number, to: number) =>
        discuss(createPlotFunction(source), { from, to });

    // Ein Orakel, das nichts beanstandet, beweist nichts: Der Bericht gehört zu einer anderen Funktion.
    it.each([
        ['x²', cube(x)],
        ['x³-3x', subtract(cube(x), scale(3.2, x))],
        ['1/x', divide(c(1), square(x))],
        ['|x|', square(x)],
        ['√x', x],
        ['sin(x)', sin(scale(1.01, x))],
        ['5', add(c(5), scale(1e-9, x))],
        ['floor(x)', ceil(x)],
    ])('beanstandet den Bericht zu %s bei einer anderen Funktion', (source, other) => {
        expect(problemsOf(other, report(source, -4, 4))).not.toEqual([]);
    });
});
