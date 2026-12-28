import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseConstant } from '../../src/core/calculus/parse.ts';
import { fromTerm } from '../../src/core/calculus/value.ts';
import { discuss } from '../../src/core/curve/discussion.ts';
import { createPlotFunction } from '../../src/core/curve/plot-function.ts';
import {
    sampleCurve,
    surveyCurve,
    type Curve,
    type SamplePoint,
    type Viewport,
} from '../../src/core/curve/sampling.ts';
import { curvesOf } from '../../src/plot/curves.ts';
import { evaluateAt, exactlyAt, gridOf, positionAt } from '../../src/plot/evaluate.ts';
import { describeRange, findTrouble } from '../../src/plot/range.ts';
import { homeViewOf, linesOf, type PlotLine, type PlotScene } from '../../src/plot/scene.ts';
import { angleTicks, describePoint, digitsOf, formatAngle } from '../../src/plot/ticks.ts';
import {
    isDrawable,
    isSameView,
    pan,
    reveal,
    roundToPixel,
    smallestRange,
    zoom,
} from '../../src/plot/viewport.ts';
import { heightsOf, largestRiseAt, runsForward, shareBeside } from '../core/curve/polyline.ts';

const NO_LAYERS = { first: false, second: false, tangent: false };

/** Szene wie nach „Zeichnen“, auf Wunsch mit fertiger Kurvendiskussion */
function sceneOf(
    source: string,
    min: number,
    max: number,
    options: Partial<PlotScene> & { readonly isDiscussed?: boolean } = {},
): PlotScene {
    const { isDiscussed = false, ...others } = options;
    const functions = source.split(' ; ').map((part) => createPlotFunction(part));
    return {
        functions,
        discussions: isDiscussed
            ? functions.map((plot) => discuss(plot, { from: min, to: max }))
            : null,
        intersections: [],
        interval: { min, max },
        layers: NO_LAYERS,
        inspection: null,
        ...others,
    };
}

const pointsOf = (
    lines: readonly PlotLine[],
    role: PlotLine['role'],
    index = 0,
): readonly SamplePoint[] =>
    lines.find((line) => line.role === role && line.index === index)?.points ?? [];

const constant = (source: string) => fromTerm(parseConstant(source, 'x'));

describe('gezeichnete Kurve', () => {
    // Die Vergleichsfunktionen sind von Hand geschrieben und gehen nicht durch den Term.
    it.each<[string, number, number, (x: number) => number]>([
        ['sin(30π·x)', -10, 10, (x) => Math.sin(30 * Math.PI * x)],
        ['cos(100π·x)', -6, 6, (x) => Math.cos(100 * Math.PI * x)],
        ['sin(2π·50·x)', -6, 6, (x) => Math.sin(100 * Math.PI * x)],
        ['sin(187x)', -10, 10, (x) => Math.sin(187 * x)],
        ['sin(π·x)', -300, 300, (x) => Math.sin(Math.PI * x)],
        ['x·sin(30π·x)', -10, 10, (x) => x * Math.sin(30 * Math.PI * x)],
        ['tan(x)', -400, 400, Math.tan],
        ['1/(1+100x²)', -10, 10, (x) => 1 / (1 + 100 * x * x)],
        ['e^(-1000000·(x-0.3)²)', -10, 10, (x) => Math.exp(-1e6 * (x - 0.3) ** 2)],
        ['√(0.0001-(x-0.013)²)', -10, 10, (x) => Math.sqrt(0.0001 - (x - 0.013) ** 2)],
        ['x^3-3x', -3, 3, (x) => x ** 3 - 3 * x],
        ['(x²+1)/(x−1)', -6, 8, (x) => (x * x + 1) / (x - 1)],
        ['ln(x)', -10, 10, (x) => Math.log(x)],
        ['floor(x²)/3', -10, 10, (x) => Math.floor(x * x) / 3],
        // Hier sprengen Zwischenwerte den Zahlenbereich.
        ['e^x/(1+e^x)', -2000, 2000, (x) => 1 / (1 + Math.exp(-x))],
        ['tan(e^x)', 0, 30, (x) => Math.tan(Math.exp(x))],
    ])('zeigt %s auf [%d; %d], wie sie ist', (source, min, max, f) => {
        const scene = sceneOf(source, min, max);
        const view = homeViewOf(scene);
        expect(shareBeside(pointsOf(linesOf(scene, view), 'curve'), f, view)).toBeLessThan(0.005);
    });

    it('reißt auch außerhalb des untersuchten Intervalls an Polen ab', () => {
        const scene = sceneOf('tan(x)', -3, 3, { isDiscussed: true });
        for (const to of [12, 30]) {
            const view = { from: -to, to, low: -5, high: 5 };
            const points = pointsOf(linesOf(scene, view), 'curve');
            const poles = Array.from({ length: 21 }, (_, k) => (k - 10 + 0.5) * Math.PI).filter(
                (x) => Math.abs(x) < to,
            );
            expect(largestRiseAt(points, poles)).toBeLessThan(0.5);
            expect(points.filter(({ y }) => y === null).length).toBeGreaterThanOrEqual(
                poles.length,
            );
        }
    });

    it.each([
        ['ln(x)', 0, 10, -1],
        ['ln(x)', -10, 10, -1],
        // Neben √2 liegen die Gleitkommazahlen so weit auseinander, dass die Werte früh enden.
        ['ln(x²-2)', -5, 5, -1],
        ['x^(-0.1)', 0, 10, 1],
    ])('verliert %s auf [%d; %d] auch weit verschoben nicht', (source, min, max, direction) => {
        for (const isDiscussed of [false, true]) {
            const scene = sceneOf(source, min, max, { isDiscussed });
            const home = homeViewOf(scene);
            for (const count of [1, 3, 5, 8, 20]) {
                const view = pan(home, 0, direction * count);
                const heights = heightsOf(pointsOf(linesOf(scene, view), 'curve'));
                expect(Math.min(...heights), `${count} Bildhöhen`).toBeLessThan(view.low);
                expect(Math.max(...heights), `${count} Bildhöhen`).toBeGreaterThan(view.high);
            }
        }
    });

    it('bleibt dicht neben einer Lücke frei von Auslöschung', () => {
        const scene = sceneOf('(1-cos(x))/x^2', -10, 10);
        const near = { from: -1e-7, to: 1e-7, low: 0.4, high: 0.6 };
        const zoomed = heightsOf(pointsOf(linesOf(scene, near), 'curve'));
        expect(Math.min(...zoomed)).toBeGreaterThan(0.499);
        expect(Math.max(...zoomed)).toBeLessThan(0.501);
        // Im Nenner bleibt durch Auslöschung oft gar nichts übrig.
        const inverse = sceneOf('x²/(1-cos(x))', -10, 10);
        const line = pointsOf(linesOf(inverse, { ...near, low: 1.9, high: 2.1 }), 'curve');
        expect(shareBeside(line, () => 2, { ...near, low: 1.9, high: 2.1 })).toBe(0);
        expect(line.filter(({ y }) => y === null).length).toBeLessThanOrEqual(1);
        // Auch im großen Bild führt bei 0 kein Strich nach unten.
        const points = pointsOf(linesOf(scene, homeViewOf(scene)), 'curve');
        const middle = points.filter(({ x }) => Math.abs(x) < 0.01);
        expect(Math.min(...heightsOf(middle))).toBeGreaterThan(0.499);
    });

    it('fällt nicht auf 0, wo nur ein Zwischenwert zu klein für eine Gleitkommazahl ist', () => {
        // Ab x = 21 gilt das für das Produkt der ersten beiden Faktoren.
        const scene = sceneOf('e^(-x²)·2^(-x²)·cosh(x²)·cosh(x²·ln(2))', 20, 26);
        const heights = heightsOf(pointsOf(linesOf(scene, homeViewOf(scene)), 'curve'));
        expect(heights.length).toBeGreaterThan(100);
        expect(Math.min(...heights)).toBeCloseTo(0.25, 3);
        expect(Math.max(...heights)).toBeCloseTo(0.25, 3);
    });

    it.each([
        ['x+|x-0.31|', 0.31],
        ['2x+|x-0.31|', 0.31],
        ['|x-1.3|+|x+1.4|', 1.3],
        ['x+e^(-|x-0.31|)', 0.31],
        ['max(x-0.31;0)', 0.31],
        ['max(sin(x);0)', 0],
    ])('verbindet die Ableitung von %s am Knick bei %d nicht', (source, kink) => {
        const layers = { ...NO_LAYERS, first: true };
        const scene = sceneOf(source, -3, 3, { layers, isDiscussed: true });
        const points = pointsOf(linesOf(scene, homeViewOf(scene)), 'first');
        const beside = points.filter(({ x }) => Math.abs(x - kink) < 1e-3);
        expect(beside.some(({ y }) => y === null)).toBe(true);
        expect(largestRiseAt(points, [kink, kink - 3e-5, kink + 3e-5])).toBeLessThan(0.1);
    });

    const everyPi = [-9, -8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8].map(
        (k) => k * Math.PI,
    );
    const golden = [(1 - Math.sqrt(5)) / 2, (1 + Math.sqrt(5)) / 2];
    it.each<[string, readonly number[]]>([
        ['max(sin(x);0)', everyPi],
        ['max(sin(x);cos(x))', everyPi.map((x) => x + Math.PI / 4)],
        ['max(x²;x+1)', golden],
        ['min(x²;4)', [-2, 2]],
        ['max(1-|x|;0)', [-1, 0, 1]],
        ['min(max(x;-1);1)', [-1, 1]],
    ])(
        'verbindet die Ableitung von %s an keinem Knick, wie das Raster auch liegt',
        (source, all) => {
            const layers = { ...NO_LAYERS, first: true };
            for (const [min, max] of [
                [-10, 10],
                [-5, 5],
                [-3, 3],
                [-2, 4],
                [-20, 20],
                [0.5, 3.7],
            ] as const) {
                for (const isDiscussed of [false, true]) {
                    const scene = sceneOf(source, min, max, { layers, isDiscussed });
                    const view = homeViewOf(scene);
                    const points = pointsOf(linesOf(scene, view), 'first');
                    const kinks = all.filter((x) => x > min && x < max);
                    const blurred = kinks.flatMap((x) => [
                        x - 1e-4,
                        x - 3e-5,
                        x,
                        x + 3e-5,
                        x + 1e-4,
                    ]);
                    const where = `[${min}; ${max}] ${isDiscussed ? 'mit' : 'ohne'} Diskussion`;
                    expect(largestRiseAt(points, blurred), where).toBeLessThan(
                        0.05 * (view.high - view.low),
                    );
                    expect(runsForward(points), where).toBe(true);
                }
            }
        },
    );

    it('zeigt Ableitungen von Stufen ohne die Spitzen des Differenzenquotienten', () => {
        const layers = { first: true, second: true, tangent: false };
        const scene = sceneOf('floor(5x)', -2, 2, { layers });
        const view = homeViewOf(scene);
        expect(view.high).toBeLessThan(20);
        for (const role of ['first', 'second'] as const) {
            expect(new Set(heightsOf(pointsOf(linesOf(scene, view), role)))).toEqual(new Set([0]));
        }
    });

    it('tastet nicht neu ab, solange sich nur die Stelle x ändert', () => {
        const scene = sceneOf('sin(x)', -10, 10);
        const view = homeViewOf(scene);
        const line = pointsOf(linesOf(scene, view), 'curve');
        const inspection = { x: 1, points: [{ y: Math.sin(1), slope: Math.cos(1) }] };
        expect(pointsOf(linesOf({ ...scene, inspection }, view), 'curve')).toBe(line);
        expect(pointsOf(linesOf(scene, pan(view, 0.1, 0)), 'curve')).not.toBe(line);
    });

    it('zeichnet zweite Ableitung und Tangente, wo es sie gibt', () => {
        const layers = { first: false, second: true, tangent: true };
        const inspection = { x: 1, points: [{ y: 1, slope: 3 }] };
        const view = { from: 0, to: 2, low: -1, high: 10 };
        const lines = linesOf(sceneOf('x^3', 0, 2, { layers, inspection }), view);
        expect(pointsOf(lines, 'second').at(-1)?.y).toBeCloseTo(12, 10);
        expect(pointsOf(lines, 'tangent')).toEqual([
            { x: 0, y: -2 },
            { x: 2, y: 4 },
        ]);
        const undefinedThere = { x: 0, points: [{ y: 0, slope: NaN }] };
        const others = linesOf(sceneOf('|x|', 0, 2, { layers, inspection: undefinedThere }), view);
        expect(others.some(({ role }) => role === 'tangent')).toBe(false);
    });
});

describe('schneller Wert', () => {
    it('fehlt nicht schon, wo die Grenzen nichts sagen', () => {
        // So dicht neben dem Pol könnte der Nenner null sein; einen Wert gibt es trotzdem.
        const { value, precise } = curvesOf(createPlotFunction('1/(1-cos(x))')).value;
        expect(precise?.boundsAt(1.5e-8)).toEqual({ low: -Infinity, high: Infinity });
        expect(value(1.5e-8)).toBeGreaterThan(1e15);
    });
});

describe('Rechenaufwand', () => {
    it.each([
        ['sin(x^15)', -10, 10],
        ['sin(e^(3x))', -10, 10],
        ['sin(e^x)', 0, 30],
        ['cos(2^x)', 0, 60],
        ['tan(e^(x²))', -100, 100],
        ['e^x/(1+e^x)', -2000, 2000],
        ['ln(sin(1000x))', -10, 10],
        ['(1-cos(x))/x²', -1e-7, 1e-7],
        ['arctan(tan(x))', -10, 10],
    ])('bleibt bei %s auf [%d; %d] begrenzt', (source, min, max) => {
        const counts = { rough: 0, enclosures: 0, preciseCost: 0 };
        const watch = ({ value, enclose, precise, blur }: Curve): Curve => ({
            value: (x) => {
                counts.rough += 1;
                return value(x);
            },
            enclose:
                enclose &&
                ((from, to) => {
                    counts.enclosures += 1;
                    return enclose(from, to);
                }),
            precise: precise && {
                ...precise,
                value: (x) => {
                    counts.preciseCost += precise.cost;
                    return precise.value(x);
                },
            },
            blur,
        });
        const scene = sceneOf(source, min, max);
        const view = homeViewOf(scene);
        const { value, slope, curvature } = curvesOf(createPlotFunction(source));
        for (const curve of [value, slope, curvature].map(watch)) {
            Object.assign(counts, { rough: 0, enclosures: 0, preciseCost: 0 });
            surveyCurve(curve, min, max);
            sampleCurve(curve, view);
            expect(counts.rough).toBeLessThan(400_000);
            expect(counts.enclosures).toBeLessThan(9_000);
            // In Mikrosekunden geschätzt
            expect(counts.preciseCost).toBeLessThan(400_000);
        }
    });
});

describe('Produkte mit vielen Faktoren', () => {
    const productOf = (count: number, factor: (k: number) => string): string =>
        Array.from({ length: count }, (_, index) => factor(index + 1)).join('·');

    it.each([
        ['x-k', (k: number) => `(x-${k})`],
        ['x²+k', (k: number) => `(x²+${k})`],
    ])('haben auch bei 30 Faktoren %s zwei exakte Ableitungen', (_, factor) => {
        const { exact, slope, curvature, value } = createPlotFunction(productOf(30, factor));
        expect(exact).not.toBeNull();
        // Mit L = ln|f| ist f′/f = L′ und f″/f = L″ + L′².
        const [x, step] = [0.37, 1e-4];
        const log = (place: number): number => Math.log(Math.abs(value(place)));
        const first = (log(x + step) - log(x - step)) / (2 * step);
        const second = (log(x + step) - 2 * log(x) + log(x - step)) / step ** 2;
        expect(slope(x) / value(x) / first).toBeCloseTo(1, 5);
        expect(curvature(x) / value(x) / (second + first ** 2)).toBeCloseTo(1, 4);
    });

    it('rechnen je Stelle nur einmal, solange sich nichts aufhebt', () => {
        const { curvature } = curvesOf(createPlotFunction(productOf(30, (k) => `sin(x+${k})`)));
        const places = Array.from({ length: 100 }, (_, index) => -3 + 0.0613 * index);
        const taken = places.filter((x) => {
            const { low, high } = curvature.precise?.boundsAt(x) ?? { low: NaN, high: NaN };
            const value = curvature.value(x);
            expect(value).toBeGreaterThanOrEqual(low);
            expect(value).toBeLessThanOrEqual(high);
            // Dann stammt der Wert aus den Grenzen, die ohnehin gebraucht werden.
            return value === low + (high - low) / 2;
        });
        expect(taken.length).toBeGreaterThan(90);
    });

    it('sind auch mit ihren Ableitungen zügig gezeichnet', () => {
        const source = productOf(20, (k) => `sin(${k}x)`);
        const { curvature } = curvesOf(createPlotFunction(source));
        let time = 0;
        const curve: Curve = {
            ...curvature,
            enclose: (from, to) => {
                time += curvature.enclosureCost ?? NaN;
                return curvature.enclose?.(from, to) ?? null;
            },
        };
        const { lowest, highest } = surveyCurve(curve, 0.1, 1);
        sampleCurve(curve, {
            from: 0.1,
            to: 1,
            low: lowest?.value ?? NaN,
            high: highest?.value ?? NaN,
        });
        // In Mikrosekunden geschätzt
        expect(time).toBeLessThan(700_000);
    });
});

describe('erster Ausschnitt', () => {
    it.each([
        ['1/(1+100x²)', -10, 10],
        ['e^(-100x²)', -10, 10],
        ['1/(x²+0.01)', -10, 10],
        ['x·e^(-x)', 0, 100],
        ['e^(-x²)', -50, 50],
        ['e^(-x)·sin(x)', 0, 50],
        ['x^3-3x', -3, 3],
    ])('enthält alle Extrem- und Wendepunkte von %s auf [%d; %d]', (source, min, max) => {
        const scene = sceneOf(source, min, max, { isDiscussed: true });
        const { low, high } = homeViewOf(scene);
        const [discussion] = scene.discussions ?? [];
        for (const { y } of [...(discussion?.extrema ?? []), ...(discussion?.inflections ?? [])]) {
            expect(y.value).toBeGreaterThan(low);
            expect(y.value).toBeLessThan(high);
        }
        // Schon vor der Diskussion passt er, sonst spränge das Bild danach.
        const before = homeViewOf({ ...scene, discussions: null });
        expect(Math.abs(before.high - high)).toBeLessThan(0.02 * (high - low));
    });

    it('zeigt sin(x)/x samt der Lücke bei 0', () => {
        const { high } = homeViewOf(sceneOf('sin(x)/x', -50, 50));
        expect(high).toBeGreaterThan(1);
        expect(high).toBeLessThan(1.2);
    });

    it('richtet sich nach allen Funktionen und Ableitungen', () => {
        const single = homeViewOf(sceneOf('sin(x)', -10, 10));
        const both = homeViewOf(sceneOf('sin(x) ; x', -10, 10));
        expect(both.high).toBeGreaterThan(5 * single.high);
        const layers = { first: true, second: true, tangent: false };
        const derived = homeViewOf(sceneOf('sin(5x)', -10, 10, { layers }));
        expect(derived.high).toBeGreaterThan(25);
        // √x ist beschränkt, seine Ableitung nicht.
        expect(homeViewOf(sceneOf('√x', 0, 10, { layers })).high).toBeLessThan(20);
    });

    it.each([
        ['1/(x-sin(x))', {}, -10, 10, 100],
        ['1/(tan(x)-x)', {}, -1, 1, 1e5],
        ['x²/(x-sin(x))', {}, -3, 3, 1000],
        ['1/(1-cos(x))', { first: true }, -1, 1, 1e5],
        ['(e^x-1)²/(x-sin(x))', { first: true }, -3, 3, 1e4],
    ])(
        'folgt bei %s (%j) auf [%d; %d] nicht dem Pol, den Auslöschung verdeckt',
        (source, layers, min, max, limit) => {
            const scene = sceneOf(source, min, max, { layers: { ...NO_LAYERS, ...layers } });
            const { low, high } = homeViewOf(scene);
            expect(high - low).toBeLessThan(limit);
        },
    );

    it('hält das Ende der genauen Rechnung nicht für einen Gipfel', () => {
        // Am rechten Rand, etwa 1,69562, geht f″ gegen −∞; so weit reicht der Aufwand nicht.
        const layers = { ...NO_LAYERS, second: true };
        const { low, high } = homeViewOf(sceneOf('arcsin(1+x²·(1-x))', -1, 3, { layers }));
        expect(high - low).toBeLessThan(1000);
    });

    it('bleibt endlich, wenn Werte an die Grenze des Zahlenbereichs stoßen', () => {
        for (const source of [
            'e^(floor(x)/x)',
            'e^(x²)',
            'e^(1/x²)·max(x;1)',
            '200!·x',
            'x^200!',
        ]) {
            const scene = sceneOf(source, -5, 7.3);
            const { low, high } = homeViewOf(scene);
            expect(Number.isFinite(high - low), source).toBe(true);
            expect(linesOf(scene, homeViewOf(scene))[0]?.points.length, source).toBeGreaterThan(1);
            expect(high).toBeGreaterThan(low);
        }
    });
});

describe('Asymptoten', () => {
    const spans = (source: string, min: number, max: number) => {
        const scene = sceneOf(source, min, max, { isDiscussed: true });
        return linesOf(scene, homeViewOf(scene))
            .filter(({ role }) => role === 'asymptote')
            .map(({ points }) => [points.at(0)?.x ?? NaN, points.at(-1)?.x ?? NaN]);
    };

    it.each([
        ['arctan(x-50)', 0, 100, 50],
        ['√((x-50)²+1)', 0, 100, 50],
        ['arctan(x+50)', -100, 0, -50],
        ['√(x²+1)', -10, 10, 0],
        ['√(x²-4)', -10, 10, 0],
    ])('wechseln bei %s auf [%d; %d] an der Stelle %d', (source, min, max, split) => {
        const [left, right] = spans(source, min, max);
        const pixel = (max - min) / 400;
        expect(left?.[0]).toBe(min);
        expect(Math.abs((left?.[1] ?? NaN) - split)).toBeLessThanOrEqual(pixel);
        expect(Math.abs((right?.[0] ?? NaN) - split)).toBeLessThanOrEqual(pixel);
        expect(right?.[1]).toBe(max);
    });

    it('gehen über die ganze Breite, wenn es nur eine gibt', () => {
        expect(spans('e^(-x)', -5, 5)).toEqual([[-5, 5]]);
        expect(spans('(x²+1)/(x−1)', -6, 8)).toEqual([[-6, 8]]);
        // Weit links ist nur die linke zu sehen.
        const scene = sceneOf('arctan(x)', -100, -50, { isDiscussed: true });
        const lines = linesOf(scene, { from: -100, to: -50, low: -2, high: 2 });
        expect(lines.filter(({ role }) => role === 'asymptote')).toHaveLength(1);
    });
});

describe('Werte an genauen Stellen', () => {
    it.each<[string, string, number]>([
        ['tan(x)', 'π/2', NaN],
        ['tan(x)', 'π', 0],
        ['sin(x)', 'π', 0],
        ['x^3-3x', '-√3', 0],
        ['1/(x-0.6)', '0.6', NaN],
        ['|x-0.6|/(x-0.6)', '0.6', NaN],
        ['√(0.6-x)', '0.6', 0],
        ['(x²-1)/(x-1)', '1', NaN],
        ['1/(sin(x)²+cos(x)²-1)', '1', NaN],
        ['ln(x)', '0', NaN],
        ['arcsin(x)', '2', NaN],
        // Wie klein der Abstand zu einem Pol auch ist: Dort gibt es einen Wert.
        ['1/x', '1E-13', 1e13],
        ['(1-cos(x))/x²', '0.00000001', 0.5],
        ['e^(x²)', '30', Infinity],
        ['floor(5x)', '0.2', 1],
        // Mit Gleitkommazahlen sind 100·0,29 und 0,3 mod 0,1 knapp auf der falschen Seite.
        ['floor(100x)', '0.29', 29],
        ['floor(x²)', '√2', 2],
        ['x mod 0.1', '0.3', 0],
        ['sign(sin(x))', 'π', 0],
        ['max(ln(x); -1)', '0', NaN],
        // Einzelne Punkte: Aus der Wurzel wird |x|·√(x − 1), und das hat bei 0 keinen Wert.
        ['√(x²·(x-1))', '0', 0],
        ['(x²·(x-1))^(1/4)', '0', 0],
        ['√((x-2)²·(x-5))', '2', 0],
        ['√(x²·(x-1))+3', '0', 3],
        ['√(x²·(x-1))/x', '0', NaN],
        ['√(x²·(x-1))', '1/2', NaN],
        // Als Bruch ausgeschrieben hätten diese Potenzen Zehntausende von Stellen.
        ['(1+1/x)^x', '5000', 2.718010050101854],
        ['(1+1/x)^x', '1603.123', 2.71743450469217],
        ['1.05^x', '20000', Infinity],
        ['0.9^x', '10000', 0],
        ['2^x', '100000', Infinity],
        ['ln(1.05^x)/x', '20000', Math.log(1.05)],
        ['√(1-1.05^x)', '20000', NaN],
        ['x^(1/x)', '0.0001', 0],
    ])('%s bei %s', (source, x, expected) => {
        const value = evaluateAt(createPlotFunction(source), 'value', constant(x));
        if (Number.isFinite(expected)) expect(value).toBeCloseTo(expected, 12);
        else expect(value).toBe(expected);
    });

    it.each<[string, string, number]>([
        // Neben 5·10⁻³²⁴ liegt die nächste Gleitkommazahl um ein Prozent daneben.
        ['lg(x)', '5E-324', Math.log10(5) - 324],
        ['lg(x)', '3.5E-320', Math.log10(3.5) - 320],
        ['x·1E300', '3.5E-320', 3.5e-20],
        ['√x', '3.5E-320', Math.sqrt(3.5) * 1e-160],
        // Diese Stelle selbst ist als Gleitkommazahl null.
        ['√x', '1E-400', 1e-200],
        ['∛x', '1E-600', 1e-200],
    ])('rechnet %s auch bei x = %s an der genauen Stelle', (source, x, expected) => {
        for (const effort of ['full', 'quick'] as const) {
            const value = evaluateAt(createPlotFunction(source), 'value', constant(x), effort);
            expect(Math.abs(value / expected - 1), effort).toBeLessThan(1e-14);
        }
    });

    it('kennt am Knick keine Ableitungen', () => {
        const plot = createPlotFunction('|x|');
        const zero = constant('0');
        expect(evaluateAt(plot, 'slope', zero)).toBeNaN();
        expect(evaluateAt(plot, 'curvature', zero)).toBeNaN();
        expect(evaluateAt(plot, 'slope', constant('2'))).toBe(1);
    });

    it('nennt an Stufen und Knicken auch ohne exakten Term keine Steigung', () => {
        for (const source of ['floor(x)', 'max(x;-x)', 'x mod 1', 'sign(x)']) {
            const plot = createPlotFunction(source);
            expect(evaluateAt(plot, 'slope', constant('0')), source).toBeNaN();
            expect(evaluateAt(plot, 'curvature', constant('0')), source).toBeNaN();
        }
        expect(evaluateAt(createPlotFunction('floor(x)'), 'slope', constant('1/2'))).toBe(0);
    });

    it('nimmt bei gerundeten Stellen den Rundungsrest als null', () => {
        const plot = createPlotFunction('x^5-x-1');
        const root = { value: 1.1673039782614187, exact: null };
        expect(evaluateAt(plot, 'value', root)).toBe(0);
        expect(evaluateAt(plot, 'value', { value: 1.1673, exact: null })).not.toBe(0);
    });

    it('rechnet in der Tabelle an der Stelle, die dasteht', () => {
        const steps = createPlotFunction('floor(10x)');
        const pole = createPlotFunction('1/(x-0.6)');
        const grid = gridOf(parseConstant('-1', 'von'), parseConstant('1', 'bis'), 20);
        expect(grid.map(({ value }) => value)).toEqual(
            Array.from({ length: 21 }, (_, index) => (index - 10) / 10),
        );
        expect(grid.map((x) => evaluateAt(steps, 'value', x))).toEqual(
            Array.from({ length: 21 }, (_, index) => index - 10),
        );
        expect(grid.map((x) => evaluateAt(pole, 'value', x)).map(Number.isNaN)).toEqual(
            grid.map(({ value }) => value === 0.6),
        );
        const turns = gridOf(parseConstant('-π', 'von'), parseConstant('π', 'bis'), 20);
        const tangent = turns.map((x) => evaluateAt(createPlotFunction('tan(x)'), 'value', x));
        expect(tangent.flatMap((y, index) => (Number.isNaN(y) ? [index] : []))).toEqual([5, 15]);
        expect([tangent[0], tangent[10], tangent[20]]).toEqual([0, 0, 0]);
    });

    it.each([
        ['tan(x)', '-2π', '2π'],
        ['sin(x)·cos(x)-sin(2x)/2', '-10', '10'],
        ['√(1-sin(x)²)-|cos(x)|', '-10', '10'],
        ['1/(x²-2)', '-√2', '√2'],
        ['arcsin(x/4)', '-10', '10'],
        ['ln(x)', '-1', '1'],
        ['e^(x²)', '-40', '40'],
        ['sinh(x)-cosh(x)', '0', '40'],
        ['x^x', '-1', '3'],
        ['floor(100x)', '0', '1'],
        ['x mod 0.1', '-1', '1'],
        ['floor(sin(x))', '-π', 'π'],
    ])('rechnet %s auf [%s; %s] in langen Tabellen so genau wie einzeln', (source, from, to) => {
        const plot = createPlotFunction(source);
        for (const x of gridOf(parseConstant(from, 'von'), parseConstant(to, 'bis'), 20)) {
            const single = evaluateAt(plot, 'value', x);
            const listed = evaluateAt(plot, 'value', x, 'quick');
            if (Number.isFinite(single)) {
                expect(Math.abs(listed - single)).toBeLessThanOrEqual(1e-12 * Math.abs(single));
            } else expect(listed).toBe(single);
        }
    });

    it.each([
        ['(1+1/x)^x', '1', '10000'],
        ['1.05^x', '0', '20000'],
        ['x^x', '1', '5000'],
        ['1000·0.9^x', '0', '10000'],
    ])(
        'füllt die Tabelle von %s auf [%s; %s] und nennt Lücken nicht zu groß',
        (source, from, to) => {
            const plot = createPlotFunction(source);
            const grid = gridOf(parseConstant(from, 'von'), parseConstant(to, 'bis'), 20);
            for (const x of grid) {
                const values = (['value', 'slope', 'curvature'] as const).map((part) =>
                    evaluateAt(plot, part, x, 'quick'),
                );
                expect(values.map(Number.isNaN), `x = ${x.value}`).toEqual([false, false, false]);
            }
        },
    );

    it.each([
        ['x²', '1/3', 'value', '1/9'],
        ['x²', '√2', 'value', '2'],
        ['x^3-3x', '-√3', 'slope', '6'],
        ['sin(x)', 'π/6', 'value', '1/2'],
        ['floor(x)', '√2', 'value', '1'],
        ['sin(x)', '1', 'value', null],
        ['(1+1/x)^x', '5000', 'value', null],
        ['1/x', '0', 'value', null],
    ] as const)(
        'kennt %s bei %s genau, wenn es ein Bruch ist (%s: %s)',
        (source, x, part, expected) => {
            const exact = exactlyAt(createPlotFunction(source), part, constant(x));
            const written = exact && (exact.d === 1n ? `${exact.n}` : `${exact.n}/${exact.d}`);
            expect(written).toBe(expected);
        },
    );

    it('stimmt mit gerundeten Dezimalstellen und Brüchen überein', async () => {
        await fc.assert(
            fc.property(
                fc.integer({ min: -500, max: 500 }),
                fc.integer({ min: 1, max: 12 }),
                (hundredths, k) => {
                    const x = hundredths / 100;
                    const value = evaluateAt(
                        createPlotFunction(`floor(${k}x)`),
                        'value',
                        positionAt(x),
                    );
                    // Ganzzahlig gerechnet, ohne Gleitkommareste
                    expect(value + 0).toBe(Math.floor((hundredths * k) / 100) + 0);
                },
            ),
            { numRuns: 200 },
        );
    });
});

describe('Hinweise zum Intervall', () => {
    const troubleOf = (source: string, min: number, max: number) =>
        findTrouble(source, surveyCurve(curvesOf(createPlotFunction(source)).value, min, max));

    it('behauptet nur Bewiesenes', () => {
        expect(troubleOf('√(-1-x²)', -10, 10)).toEqual({
            message: '√(-1-x²) hat im Intervall keine reellen Werte.',
            isEmpty: true,
        });
        expect(troubleOf('floor(√(-1-x²))', -10, 10)).toEqual({
            message: 'Im Intervall wurden keine reellen Werte von floor(√(-1-x²)) gefunden.',
            isEmpty: true,
        });
        // Der Nenner ist überall null, auch wenn die Gleitkommarechnung Reste übrig lässt.
        for (const source of ['1/(sin(x)²+cos(x)²-1)', '1/(sin(x)·cos(x)-sin(2x)/2)']) {
            expect(troubleOf(source, -10, 10)?.message).toContain('hat im Intervall keine reellen');
        }
        expect(troubleOf('x²', -10, 10)).toBeNull();
        expect(troubleOf('ln(x)', -10, 10)).toBeNull();
    });

    it.each(['0.001', '0.0001', '0.0000001'])(
        'findet Halbkreise mit dem Radius %s, wo auch immer sie liegen',
        (radius) => {
            for (let index = 0; index < 12; index += 1) {
                const middle = (9.013 - index * 1.4637).toFixed(4);
                const source = `√(${radius}²-(x-${middle})²)`.replace('x--', 'x+');
                expect(troubleOf(source, -10, 10)?.isEmpty, source).toBe(false);
            }
        },
    );

    // Sinus und Kosinus sind überall erklärt, nur die Ziffern ihres Winkels fehlen hier.
    it.each<[string, number, number]>([
        ['sin(200!*x)', -10, 10],
        ['sin(e^(x²))', 30, 60],
        ['sin(x^400)', 10, 20],
        ['sin(x+1E400)', -10, 10],
        ['x+cos(1E9000)', -10, 10],
        ['cos(x^x)', 500, 1000],
        ['sin(sinh(x))', 1000, 2000],
        ['sin(1E9000·x)', -10, 10],
    ])('nennt %s auf [%d; %d] nicht berechenbar statt nirgends reell', (source, min, max) => {
        expect(troubleOf(source, min, max)).toEqual({
            message: `Die Werte von ${source} lassen sich im Intervall nicht genau genug berechnen.`,
            isEmpty: true,
        });
    });

    it('sagt es auch, wenn wie bei sin(0) nur eine einzelne Stelle feststeht', () => {
        for (const source of ['sin(200!*x)', 'x+tan(1E400·x)']) {
            expect(troubleOf(source, 0, 10)).toEqual({
                message: `Die Werte von ${source} lassen sich im Intervall fast nirgends genau genug berechnen.`,
                isEmpty: false,
            });
        }
        // Hier steht der Anfang der Kurve fest, und der ist zu sehen.
        expect(troubleOf('sin(e^(x²))', 20, 60)).toBeNull();
    });

    it('beweist auch neben unberechenbaren Winkeln, dass es keine Werte gibt', () => {
        expect(troubleOf('√(sin(1E400·x)-2)', -10, 10)?.message).toContain(
            'hat im Intervall keine reellen Werte',
        );
    });

    it('hält zu kleine Zwischenwerte nicht für null', () => {
        const { values, lowest, highest } = surveyCurve(
            curvesOf(createPlotFunction('ln(1E-400·x)')).value,
            1,
            5,
        );
        expect(values.every(Number.isFinite)).toBe(true);
        // −400·ln 10 und dazu ln 5
        expect(lowest?.value).toBeCloseTo(-921.0340371976183, 9);
        expect(highest?.value).toBeCloseTo(-919.4245992851842, 9);
        expect(troubleOf('ln(1E-400·x)', 1, 5)).toBeNull();
        expect(troubleOf('ln(-1E-400·x)', 1, 5)?.message).toContain('keine reellen Werte');
    });

    // Links der Null heben sich die Summanden genau auf; dort ist der Logarithmus nicht erklärt.
    it.each(['(|x|+x)/(|x|+x)', 'ln(|x|+x)', '1/(|x|+x)', 'ln(|sin(x)|+sin(x))'])(
        'zeichnet %s bis dicht an den Rand des Definitionsbereichs',
        (source) => {
            const { value } = curvesOf(createPlotFunction(source));
            const line = sampleCurve(value, { from: -3, to: 3, low: -20, high: 20 });
            const places = line.flatMap(({ x, y }) => (y === null ? [] : [x]));
            expect(Math.min(...places)).toBeGreaterThan(0);
            expect(Math.min(...places)).toBeLessThan(0.001);
            // Auch wo es keine Werte gibt, ist das entschieden.
            expect(surveyCurve(value, -3, 3).values.filter(Number.isNaN).length).toBeGreaterThan(
                140,
            );
        },
    );

    it('zitiert lange Funktionen nur gekürzt', () => {
        const source = `√(−1${'−x²'.repeat(50)})`;
        const message = troubleOf(source, -10, 10)?.message ?? '';
        expect(message).toMatch(/^√\(−1−x².*… hat im Intervall keine reellen Werte\.$/);
        expect(message.length).toBeLessThan(100);
    });

    it('zeichnet auch, was nur in einem schmalen Bereich reell ist', () => {
        const trouble = troubleOf('√(0.0001-(x-0.013)²)', -10, 10);
        expect(trouble?.isEmpty).toBe(false);
        expect(trouble?.message).toMatch(/nur in einem schmalen Teil .* bei x ≈ 0\.0\d+\./);
    });

    it('unterscheidet zu große Werte', () => {
        expect(troubleOf('e^(x²)', 30, 40)?.message).toContain('zu groß für die Zeichnung');
        expect(troubleOf('e^(x²)', 0, 40)).toBeNull();
    });

    it.each([
        ['-10', '10', 'Intervall [−10; 10]'],
        ['-2π', '2π', 'Intervall [−2·π; 2·π]'],
        ['0.1', '1/3', 'Intervall [0.1; 1/3]'],
        ['0', '√2+√3+√5+π', 'Intervall [0; ≈ 8.52392500103]'],
    ])('schreibt [%s; %s] als %s', (from, to, expected) => {
        const [start, end] = [constant(from), constant(to)];
        const range = {
            min: start.value,
            max: end.value,
            from: parseConstant(from, 'von'),
            to: parseConstant(to, 'bis'),
        };
        expect(describeRange(range)).toBe(expected);
    });
});

describe('Ausschnitt', () => {
    const view: Viewport = { from: 0.9, to: 2.1, low: -2, high: 2 };

    it('rückt eine Stelle ins Bild, ohne den Zoom zu ändern', () => {
        const moved = reveal(view, -1.7, 0);
        expect(moved.to - moved.from).toBeCloseTo(1.2, 12);
        expect((moved.from + moved.to) / 2).toBeCloseTo(-1.7, 12);
        expect([moved.low, moved.high]).toEqual([-2, 2]);
        expect(reveal(view, 1, 1)).toEqual(view);
        expect(reveal(view, 1, 50).high).toBe(52);
        // An einem Pol gibt es keinen Punkt.
        expect(reveal(view, 5, NaN)).toMatchObject({ low: -2, high: 2 });
    });

    it('lässt sich schrittweise verschieben und vergrößern', () => {
        const start = { from: 0, to: 10, low: 0, high: 4 };
        expect(pan(start, 0.1, -0.5)).toEqual({ from: 1, to: 11, low: -2, high: 2 });
        const limits = { x: 1, y: 1 };
        expect(zoom(start, 2, limits)).toEqual({ from: 2.5, to: 7.5, low: 1, high: 3 });
        expect(zoom(zoom(start, 2, limits), 0.5, limits)).toEqual(start);
        expect(zoom(start, 100, limits)).toEqual({ from: 4.5, to: 5.5, low: 1.5, high: 2.5 });
    });

    it('vergleicht x und y je mit ihrer eigenen Größe', () => {
        const flat = { from: -1000, to: 1000, low: -1e-6, high: 1e-6 };
        expect(isSameView(flat, { ...flat, low: -0.4e-6, high: 1.6e-6 })).toBe(false);
        expect(isSameView(flat, { ...flat, from: -1000 + 1e-9 })).toBe(true);
        const far = { from: 1e9, to: 1e9 + 1e-3, low: 0, high: 1 };
        expect(isSameView(far, { ...far, to: far.to + 1.2e-7 })).toBe(true);
        expect(isSameView(far, { ...far, from: far.from + 1e-5, to: far.to + 1e-5 })).toBe(false);
    });

    it('hört auf zu vergrößern, bevor die Gleitkommazahlen ausgehen', () => {
        expect(smallestRange(-10, 10)).toBeCloseTo(2e-6, 15);
        expect(smallestRange(1e9, 1e9 + 1)).toBeGreaterThanOrEqual(1e-3);
        expect(isDrawable(0, 1e-300)).toBe(true);
        expect(isDrawable(1, 1 + 1e-15)).toBe(false);
    });

    it('rundet angeklickte Stellen höchstens um einen halben Bildpunkt', async () => {
        expect(roundToPixel(100048.01, 0.25)).toBe(100048);
        expect(roundToPixel(2000.3951, 0.005)).toBe(2000.395);
        expect(roundToPixel(3.14150123, 5e-6)).toBe(3.141501);
        expect(roundToPixel(123456, 250)).toBe(123500);
        expect(Object.is(roundToPixel(-0.001, 0.05), 0)).toBe(true);
        const magnitude = fc.integer({ min: -9, max: 9 }).map((exponent) => 10 ** exponent);
        await fc.assert(
            fc.property(
                fc.double({ min: -1, max: 1, noNaN: true }),
                magnitude,
                fc.double({ min: 1e-3, max: 1, noNaN: true }),
                (share, size, zoomed) => {
                    const [x, pixel] = [share * size, (zoomed * size) / 400];
                    expect(Math.abs(roundToPixel(x, pixel) - x)).toBeLessThanOrEqual(0.51 * pixel);
                },
            ),
        );
    });
});

describe('Beschriftung', () => {
    it('unterscheidet benachbarte Teilstriche', () => {
        const far = [1000000, 1000000.2, 1000000.4, 1000000.6];
        const labels = far.map((value) => Number(value.toPrecision(digitsOf(far))));
        expect(labels).toEqual(far);
        const deep = [3.1415926, 3.14159262, 3.14159264];
        expect(new Set(deep.map((value) => value.toPrecision(digitsOf(deep)))).size).toBe(3);
        expect(digitsOf([-10, -5, 0, 5, 10])).toBe(6);
        expect(digitsOf([5])).toBe(6);
        expect(digitsOf([1, 1 + Number.EPSILON])).toBe(15);
    });

    it('nennt Punkte so genau, wie sie zu sehen sind', () => {
        const wide = { from: -10, to: 10, low: -1, high: 1 };
        expect(describePoint(1 / 3, 0.123456789, wide)).toBe('(0.333333 | 0.123457)');
        const narrow = { from: 1e6, to: 1e6 + 1, low: 0, high: 1 };
        expect(describePoint(1000000.25, 0, narrow)).toBe('(1000000.25 | 0)');
        expect(describePoint(-2.5, -1e-7, wide)).toBe('(−2.5 | −1E−7)');
    });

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
