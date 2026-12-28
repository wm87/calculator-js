import { describe, expect, it } from 'vitest';
import { valueAt } from '../../src/core/calculus/precise.ts';
import { discuss } from '../../src/core/curve/discussion.ts';
import { createPlotFunction } from '../../src/core/curve/plot-function.ts';
import { homeViewOf, linesOf, type PlotLine, type PlotScene } from '../../src/plot/scene.ts';

/** Größter Abstand der Linie vom wahren Wert, als Anteil der Bildhöhe, und Breite ihrer Lücken */
function errorsOf(source: string, role: PlotLine['role'], [min, max]: readonly [number, number]) {
    const plot = createPlotFunction(source);
    const { exact } = plot;
    if (exact === null) throw new Error('Kein exakter Term');
    const term = role === 'curve' ? exact.term : role === 'first' ? exact.first : exact.second;
    return [null, [discuss(plot, { from: min, to: max })]].map((discussions) => {
        const scene: PlotScene = {
            functions: [plot],
            discussions,
            intersections: [],
            interval: { min, max },
            layers: { first: role === 'first', second: role === 'second', tangent: false },
            inspection: null,
        };
        const view = homeViewOf(scene);
        const height = view.high - view.low;
        const cut = (y: number) => Math.min(Math.max(y, view.low - height), view.high + height);
        const points = linesOf(scene, view)
            .filter((line) => line.role === role)
            .flatMap((line) => line.points)
            .filter(({ y }) => y !== null);
        const errors = points.map(({ x, y }) => {
            const truth = valueAt(term, x, 'full') ?? NaN;
            // Dichter an der Lücke kennt auch die Rechnung mit 4096 Bits keinen Wert.
            return Number.isNaN(truth) ? 0 : Math.abs(cut(truth) - cut(y ?? NaN)) / height;
        });
        const steps = points.slice(1).map(({ x }, index) => x - (points[index]?.x ?? NaN));
        return { error: Math.max(...errors), gap: Math.max(...steps) / (max - min) };
    });
}

describe('Linien neben hebbaren Lücken', () => {
    it.each([
        ['1/x²-1/sin(x)²', 'curve', [-1, 1]],
        ['1/x²-1/sin(x)²', 'curve', [-0.05, 0.05]],
        ['1/sin(x)²-1/x²', 'curve', [-2, 2]],
        ['1/x²-1/tan(x)²', 'curve', [-1, 1]],
        ['1/x²-cot(x)/x', 'curve', [-1, 1]],
        ['(1-cos(x))/x²', 'curve', [-1e-4, 1e-4]],
        ['(e^x-1)/x', 'curve', [-1.5e-5, 8.5e-5]],
        ['(x-sin(x))/x³', 'second', [-1, 1]],
        ['1/x²-1/sin(x)²', 'second', [-1, 1]],
        ['(e^x-1-x)/x²', 'second', [-1, 1]],
        ['1/ln(1+x)-1/x', 'second', [-0.9, 1]],
        ['1/x-1/sin(x)', 'first', [-1, 1]],
        // Hier reicht der Aufwand für genaue Werte nicht mehr überall.
        ['(tan(x)-x)/x³', 'second', [-0.001, 0.001]],
        ['1/x-1/sin(x)', 'second', [-1e-7, 3e-7]],
        // Zähler und Nenner verschwinden beide erst in dritter Ordnung.
        ['(e^x-e^(-x)-2x)/(x-sin(x))', 'curve', [-0.1, 0.1]],
        ['(e^x-e^(-x)-2x)/(x-sin(x))', 'first', [-1, 1]],
        ['(e^x-e^(-x)-2x)/(x-sin(x))', 'second', [-0.1, 0.1]],
        ['(x-sin(x))/(x-tan(x))', 'first', [-1, 1]],
        ['(x-sin(x))/(x-tan(x))', 'second', [-0.1, 0.1]],
        ['(x-arctan(x))/(x-sin(x))', 'second', [-3, 3]],
        ['(2·sin(x)-sin(2x))/(x-sin(x))', 'first', [-3, 3]],
        ['(2·sin(x)-sin(2x))/(x-sin(x))', 'second', [-1, 1]],
    ] as const)('zeigen %s (%s) auf %j ohne falsche Spitzen', (source, role, interval) => {
        for (const { error, gap } of errorsOf(source, role, interval)) {
            expect(error).toBeLessThan(0.02);
            expect(gap).toBeLessThan(0.02);
        }
    });
});
