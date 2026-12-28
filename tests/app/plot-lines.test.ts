import { describe, expect, it } from 'vitest';
import { createPlotFunction } from '../../src/core/curve/plot-function.ts';
import { sampleCurve, type Curve } from '../../src/core/curve/sampling.ts';
import { curvesOf } from '../../src/plot/curves.ts';
import { lineOf, movingLineOf } from '../../src/plot/lines.ts';
import { pan, zoom } from '../../src/plot/viewport.ts';
import { runsForward, shareBeside } from '../core/curve/polyline.ts';

const VIEW = { from: -10, to: 10, low: -30, high: 30 };
const LIMITS = { x: 1e-6, y: 1e-6 };
const FULL = { breaks: [], effort: 1 / 3 };
const MOVING = { breaks: [], effort: 0.1 };

/** Ableitung aus Funktionswerten, die ihre Auswertungen zählt */
function counted(source: string): { readonly curve: Curve; readonly count: () => number } {
    const { slope } = curvesOf(createPlotFunction(source));
    let calls = 0;
    const value = (x: number): number => {
        calls += 1;
        return slope.value(x);
    };
    const count = (): number => {
        const before = calls;
        calls = 0;
        return before;
    };
    return { curve: { ...slope, value }, count };
}

describe('Linien teurer Kurven in Bewegung', () => {
    it.each(['min(sin(5x);0.5)', 'max(sin(20x);0)', 'max(sin(x);cos(x))', 'sin(10x) mod 1'])(
        'rechnen bei f′ von %s nur den neuen Rand',
        (source) => {
            const { curve, count } = counted(source);
            lineOf(curve, VIEW, FULL);
            const all = count();
            let view = VIEW;
            for (const [right, up] of [
                [0.05, 0],
                [0.05, 0.1],
                [-0.15, -0.05],
                [0, 0.2],
            ] as const) {
                view = pan(view, right, up);
                const line = movingLineOf(curve, view, MOVING);
                expect(count()).toBeLessThan(0.05 * all + 1.5 * Math.abs(right) * all);
                expect(runsForward(line)).toBe(true);
                expect(shareBeside(line, curve.value, view)).toBeLessThan(0.005);
                count();
            }
            // Auch in Ruhe fehlt dem verschobenen Bild nichts.
            lineOf(curve, view, FULL);
            expect(count()).toBe(0);
        },
    );

    it('werden beim Vergrößern erst in Ruhe feiner', () => {
        const { curve, count } = counted('min(sin(5x);0.5)');
        lineOf(curve, VIEW, FULL);
        count();
        const near = zoom(VIEW, 1.25, LIMITS);
        const quick = movingLineOf(curve, near, MOVING);
        expect(count()).toBe(0);
        expect(quick[0]?.x).toBeLessThanOrEqual(near.from);
        expect(quick.at(-1)?.x).toBeGreaterThanOrEqual(near.to);
        expect(lineOf(curve, near, FULL)).toEqual(sampleCurve(curve, near, FULL));
        count();
        expect(runsForward(movingLineOf(curve, zoom(near, 10, LIMITS), MOVING))).toBe(true);
        expect(count()).toBe(0);
        // Noch weiter vergrößert fielen die Ecken der alten Linie auf.
        movingLineOf(curve, zoom(near, 100, LIMITS), MOVING);
        expect(count()).toBeGreaterThan(1000);
    });

    it('beginnen neu, wo die alte Linie gekürzt ist oder andere Lücken hat', () => {
        const { curve, count } = counted('max(x³;0)');
        lineOf(curve, VIEW, FULL);
        count();
        movingLineOf(curve, pan(VIEW, 0, 1.5), MOVING);
        expect(count()).toBeGreaterThan(1000);
        movingLineOf(curve, pan(VIEW, 0, 1.6), { ...MOVING, breaks: [0] });
        expect(count()).toBeGreaterThan(1000);
    });

    it('kosten bei schnellen Kurven nichts an Genauigkeit', () => {
        const { value } = curvesOf(createPlotFunction('sin(5x)'));
        const view = { from: -10, to: 10, low: -1.2, high: 1.2 };
        lineOf(value, view, FULL);
        const near = zoom(view, 1.25, LIMITS);
        expect(movingLineOf(value, near, MOVING)).toEqual(sampleCurve(value, near, MOVING));
    });
});
