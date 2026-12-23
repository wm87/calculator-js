import { compile } from 'mathjs';
import { derivativeOf } from './calculus/differentiate.ts';
import { toFunction } from './calculus/numeric.ts';
import { parseFunction } from './calculus/parse.ts';
import { CalculatorError } from './errors.ts';

export type PlotFunction = (x: number) => number | null;

export interface PlotPoint {
    readonly x: number;
    readonly y: number;
}

/** Punkt mit den Ableitungen von f an dieser Stelle */
export interface CurvePoint extends PlotPoint {
    readonly slope: number | null;
    readonly curvature: number | null;
}

export interface PlotSample {
    readonly x: number;
    /** `null` außerhalb des reellen Definitionsbereichs. */
    readonly y: number | null;
    readonly slope: number | null;
    readonly curvature: number | null;
}

export type RootKind = 'exact' | 'sign-change' | 'touch';

export interface PlotAnalysis {
    readonly expression: string;
    readonly samples: readonly PlotSample[];
    readonly roots: readonly (CurvePoint & { readonly kind: RootKind })[];
    readonly extrema: readonly (CurvePoint & { readonly kind: 'maximum' | 'minimum' })[];
    readonly saddlePoints: readonly CurvePoint[];
    readonly discontinuities: readonly { readonly x: number; readonly type: 'domain' | 'jump' }[];
    readonly minimum: PlotPoint | null;
    readonly maximum: PlotPoint | null;
}

export const MAX_PLOT_FUNCTIONS = 5;
const DEFAULT_SAMPLES = 400;

// Gleiche Bedeutung wie auf dem Tastenfeld: log ist dekadisch, ln natürlich.
const FUNCTIONS = {
    ln: (value: number) => Math.log(value),
    log: (value: number, base = 10) =>
        base === 10 ? Math.log10(value) : Math.log(value) / Math.log(base),
};

export function normalizePlotExpression(source: string): string {
    return (
        source
            .trim()
            .replace(/^(?:[a-z]\w*\s*\(\s*x\s*\)|y)\s*=(?!=)\s*/i, '')
            .replaceAll('×', '*')
            .replaceAll('·', '*')
            .replaceAll('÷', '/')
            .replaceAll('−', '-')
            .replaceAll('π', ' pi ')
            .replaceAll('√', 'sqrt')
            .replaceAll('²', '^2')
            .replaceAll('³', '^3')
            .replace(/(sin|cos|tan)⁻¹/g, 'a$1')
            // Explizites `*`, weil mathjs `1/2x` sonst als 1/(2x) liest. Ziffern in Namen wie
            // `log10(` und Exponenten wie `1e5` bleiben unberührt.
            .replace(/(?<![\w.])(\d+(?:\.\d+)?|\.\d+)\s*(?=\(|(?!e[+-]?\d|mod\b)[a-z])/gi, '$1*')
            .replace(/\)\s*(?=\(|\d|(?!mod\b)[a-z])/gi, ')*')
            .replace(/\bx\s*(?=\()/g, 'x*')
            .trim()
    );
}

export function createPlotFunction(source: string): PlotFunction {
    const expression = normalizePlotExpression(source);
    let evaluateAt: (x: number) => unknown;
    try {
        const code = compile(expression);
        evaluateAt = (x) => code.evaluate({ ...FUNCTIONS, x }) as unknown;
    } catch {
        throw new CalculatorError('syntax', `Funktion nicht lesbar: ${source}`);
    }

    try {
        evaluateAt(1);
    } catch (error) {
        const unknownName = /^Undefined (?:symbol|function) (\S+)/.exec(
            error instanceof Error ? error.message : '',
        )?.[1];
        if (unknownName !== undefined) {
            throw new CalculatorError('syntax', `Unbekannter Name „${unknownName}“ in ${source}`);
        }
    }

    return (x) => {
        try {
            const value = evaluateAt(x);
            return typeof value === 'number' && Number.isFinite(value) ? value : null;
        } catch {
            return null;
        }
    };
}

export function parsePlotExpressions(source: string): string[] {
    const expressions = source
        .split(/[;\n]+/)
        .map((expression) => expression.trim())
        .filter((expression) => expression !== '');
    if (expressions.length > MAX_PLOT_FUNCTIONS) {
        throw new CalculatorError('input', `Höchstens ${MAX_PLOT_FUNCTIONS} Funktionen möglich`);
    }
    return expressions;
}

function derivative(f: PlotFunction, x: number, h: number): number | null {
    const right = f(x + h);
    const left = f(x - h);
    if (right === null || left === null) return null;
    if (Math.abs(right - left) > 1e6) return null;
    return (right - left) / (2 * h);
}

function secondDerivative(f: PlotFunction, x: number, h: number): number | null {
    const center = f(x);
    const right = f(x + h);
    const left = f(x - h);
    if (center === null || right === null || left === null) return null;
    return (right - 2 * center + left) / (h * h);
}

interface Derivatives {
    readonly slope: PlotFunction;
    readonly curvature: PlotFunction;
}

/** Stellen, an denen beide Lesarten einer Funktion verglichen werden */
const PROBES = [-7.3, -2.1, -0.6, 0.4, 1.7, 3.9, 8.2];
/** Kleinere Steigungen sind Rundungsreste der Nullstellensuche. */
const FLAT = 1e-9;

/**
 * Exakt berechnete Ableitungen. Der Plotter versteht mehr Schreibweisen als die Analysis; bei
 * unbekannten oder anders gelesenen Termen bleibt es beim Differenzenquotienten.
 */
function exactDerivatives(source: string, f: PlotFunction): Derivatives | null {
    try {
        const { term } = parseFunction(source);
        const own = toFunction(term);
        const isSame = PROBES.every((x) => {
            const [value, other] = [f(x), own(x)];
            if (value === null || Number.isNaN(other)) return value === null && Number.isNaN(other);
            return Math.abs(value - other) <= 1e-9 * Math.max(1, Math.abs(value));
        });
        if (!isSame) return null;
        const first = derivativeOf(term);
        const [slope, curvature] = [first, derivativeOf(first)].map((derivative) => {
            const evaluate = toFunction(derivative);
            return (x: number): number | null => {
                const value = evaluate(x);
                if (Number.isNaN(value)) return null;
                return Math.abs(value) < FLAT ? 0 : value;
            };
        });
        return slope === undefined || curvature === undefined ? null : { slope, curvature };
    } catch (error) {
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

/** Bisektion; `null`, wenn kein Vorzeichenwechsel vorliegt oder `f` im Intervall undefiniert ist. */
function bisect(
    f: PlotFunction,
    start: number,
    end: number,
    valueTolerance: number,
    widthTolerance: number,
): number | null {
    let low = start;
    let high = end;
    let lowValue = f(low);
    const highValue = f(high);
    if (lowValue === null || highValue === null || lowValue * highValue > 0) return null;
    if (lowValue === 0) return low;
    if (highValue === 0) return high;

    for (let iteration = 0; iteration < 60; iteration += 1) {
        const middle = 0.5 * (low + high);
        const value = f(middle);
        if (value === null) return null;
        if (Math.abs(value) < valueTolerance || high - low < widthTolerance) return middle;
        if (lowValue * value <= 0) {
            high = middle;
        } else {
            low = middle;
            lowValue = value;
        }
    }
    return 0.5 * (low + high);
}

function dedupe<T extends { readonly x: number }>(points: readonly T[], distance: number): T[] {
    const unique: T[] = [];
    for (const point of points) {
        if (!unique.some((existing) => Math.abs(existing.x - point.x) <= distance)) {
            unique.push(point);
        }
    }
    return unique;
}

interface Gap {
    readonly x: number;
    readonly type: 'domain' | 'jump';
    /** Höhe des Sprungs; unendlich, wenn eine Seite undefiniert ist. */
    readonly height: number;
}

/**
 * Neben einem Pol sind meist mehrere Rasterintervalle auffällig. Benachbarte Funde werden
 * zusammengefasst und dort verortet, wo der Sprung am höchsten ist.
 */
function mergeGaps(gaps: readonly Gap[], distance: number): PlotAnalysis['discontinuities'] {
    const clusters: Gap[][] = [];
    for (const gap of gaps) {
        const cluster = clusters.at(-1);
        const last = cluster?.at(-1);
        if (cluster !== undefined && last !== undefined && gap.x - last.x <= distance) {
            cluster.push(gap);
        } else {
            clusters.push([gap]);
        }
    }
    return clusters.map((cluster) => {
        const height = Math.max(...cluster.map((gap) => gap.height));
        const highest = cluster.filter((gap) => gap.height === height);
        return {
            x: highest.reduce((sum, gap) => sum + gap.x, 0) / highest.length,
            type: highest.some((gap) => gap.type === 'domain') ? 'domain' : 'jump',
        };
    });
}

function isJump(from: PlotPoint, to: PlotPoint, span: number): boolean {
    const slope = Math.abs(to.y - from.y) / Math.max(to.x - from.x, 1e-9);
    const scale = Math.max(1, Math.abs(from.y), Math.abs(to.y));
    return slope > Math.max(250, (scale / Math.max(span, 1)) * 120);
}

function isDefined<T extends PlotSample>(sample: T | undefined): sample is T & PlotPoint {
    return sample !== undefined && sample.y !== null;
}

function haveOppositeSigns(a: number | null, b: number | null): boolean {
    return a !== null && b !== null && a * b < 0;
}

/**
 * Numerische Kurvendiskussion auf einem Raster. Kandidaten werden aus Vorzeichenwechseln
 * benachbarter Stützstellen gewonnen und anschließend per Bisektion verfeinert.
 */
export function analyzePlot(
    expression: string,
    start: number,
    end: number,
    sampleCount = DEFAULT_SAMPLES,
): PlotAnalysis {
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
        throw new CalculatorError('input', 'Intervall ungültig: „von“ muss kleiner als „bis“ sein');
    }

    const f = createPlotFunction(expression);
    const span = end - start;
    const step = span / sampleCount;
    const h = Math.max(1e-5, Math.min(step * 0.1, 1e-3));
    const exact = exactDerivatives(expression, f);
    const slopeAt = (x: number): number | null => exact?.slope(x) ?? derivative(f, x, h);
    const curvatureAt = (x: number): number | null =>
        exact?.curvature(x) ?? secondDerivative(f, x, h);
    /** An Knicken wie bei |x| gibt es keine Ableitung, der Differenzenquotient täuscht dort eine vor. */
    const describe = (x: number, y: number): CurvePoint =>
        exact === null
            ? { x, y, slope: derivative(f, x, h), curvature: secondDerivative(f, x, h) }
            : { x, y, slope: exact.slope(x), curvature: exact.curvature(x) };

    const samples = Array.from({ length: sampleCount + 1 }, (_, index): PlotSample => {
        const x = start + index * step;
        const y = f(x);
        return {
            x,
            y,
            slope: y === null ? null : slopeAt(x),
            curvature: y === null ? null : curvatureAt(x),
        };
    });

    const roots: PlotAnalysis['roots'][number][] = [];
    const touches: PlotAnalysis['roots'][number][] = [];
    const extrema: PlotAnalysis['extrema'][number][] = [];
    const saddlePoints: CurvePoint[] = [];
    const gaps: Gap[] = [];
    let minimum: PlotPoint | null = null;
    let maximum: PlotPoint | null = null;

    for (const [index, current] of samples.entries()) {
        const previous = samples[index - 1];
        const next = samples[index + 1];

        if (previous !== undefined) {
            const x = 0.5 * (previous.x + current.x);
            if (isDefined(previous) && isDefined(current)) {
                if (isJump(previous, current, span)) {
                    gaps.push({ x, type: 'jump', height: Math.abs(current.y - previous.y) });
                }
            } else if (isDefined(previous) !== isDefined(current)) {
                gaps.push({ x, type: 'domain', height: Infinity });
            }
        }

        if (!isDefined(current)) continue;
        if (minimum === null || current.y < minimum.y) minimum = { x: current.x, y: current.y };
        if (maximum === null || current.y > maximum.y) maximum = { x: current.x, y: current.y };

        const smoothBefore = isDefined(previous) && !isJump(previous, current, span);
        const smoothAfter = isDefined(next) && !isJump(current, next, span);

        if (current.y === 0 && previous?.y !== 0 && next?.y !== 0) {
            let kind: RootKind = 'exact';
            if (smoothBefore && smoothAfter && previous.y * next.y !== 0) {
                kind = previous.y * next.y < 0 ? 'sign-change' : 'touch';
            }
            roots.push({ ...describe(current.x, 0), kind });
        } else if (smoothBefore && previous.y * current.y < 0) {
            const x = bisect(f, previous.x, current.x, 1e-12, 1e-12);
            if (x !== null) roots.push({ ...describe(x, f(x) ?? 0), kind: 'sign-change' });
        }

        if (!smoothBefore || !smoothAfter) continue;

        const before = previous.slope;
        const after = next.slope;
        if (before === null || current.slope === null || after === null) continue;
        if (before === 0 && after === 0) continue; // Plateau ohne einzelnen Extrempunkt

        if (before * after < 0 || (current.slope === 0 && before * after <= 0)) {
            const x =
                bisect(slopeAt, previous.x, next.x, exact === null ? 1e-9 : 1e-13, 1e-12) ??
                current.x;
            const y = f(x);
            const curvature = curvatureAt(x);
            if (y === null) continue;
            const point = describe(x, y);

            if (curvature !== null && Math.abs(curvature) > 1e-5) {
                extrema.push({ ...point, kind: curvature < 0 ? 'maximum' : 'minimum' });
            } else if (before * after < 0) {
                // Flache Extrema wie bei x⁴: f'' verschwindet, der Vorzeichenwechsel von f' zählt.
                extrema.push({ ...point, kind: before > 0 ? 'maximum' : 'minimum' });
            } else if (haveOppositeSigns(previous.curvature, next.curvature)) {
                saddlePoints.push(point);
            }

            // Doppelte Nullstellen liegen im Extremum und haben keinen Vorzeichenwechsel.
            const scale = Math.max(Math.abs(previous.y), Math.abs(next.y));
            if (Math.abs(y) <= 1e-6 * Math.max(scale, 1e-6))
                touches.push({ ...point, kind: 'touch' });
        } else if (
            Math.abs(current.slope) < 1e-3 &&
            haveOppositeSigns(previous.curvature, next.curvature)
        ) {
            saddlePoints.push(describe(current.x, current.y));
        }
    }

    const distance = Math.max(span * 1e-6, step * 1.5);
    return {
        expression,
        samples,
        roots: dedupe([...roots, ...touches], distance).sort((a, b) => a.x - b.x),
        extrema: dedupe(extrema, distance),
        saddlePoints: dedupe(saddlePoints, distance),
        discontinuities: mergeGaps(gaps, distance),
        minimum,
        maximum,
    };
}
