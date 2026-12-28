import { toFunction } from '../core/calculus/numeric.ts';
import type { RealFunction } from '../core/curve/compile.ts';
import type { Asymptote, Discussion, Intersection } from '../core/curve/discussion.ts';
import type { PlotFunction } from '../core/curve/plot-function.ts';
import {
    chooseHeight,
    extentOf,
    sampleCurve,
    type Curve,
    type SamplePoint,
    type Viewport,
} from '../core/curve/sampling.ts';
import { curvesOf, surveyOf } from './curves.ts';
import { lineOf, movingLineOf } from './lines.ts';

export interface PlotLayers {
    readonly first: boolean;
    readonly second: boolean;
    readonly tangent: boolean;
}

/** Untersuchte Stelle mit Wert und Steigung je Funktion; `NaN`, wo es sie nicht gibt */
export interface Inspection {
    readonly x: number;
    readonly points: readonly { readonly y: number; readonly slope: number }[];
}

/** Alles, was der Graph zeigt */
export interface PlotScene {
    readonly functions: readonly PlotFunction[];
    /** Fehlt, solange die Kurvendiskussion noch rechnet. */
    readonly discussions: readonly Discussion[] | null;
    readonly intersections: readonly Intersection[];
    readonly interval: { readonly min: number; readonly max: number };
    readonly layers: PlotLayers;
    readonly inspection: Inspection | null;
}

/** Linie im Graphen; `index` ist die Nummer der Funktion, zu der sie gehört. */
export interface PlotLine {
    readonly role: 'asymptote' | 'curve' | 'first' | 'second' | 'tangent';
    readonly index: number;
    readonly points: readonly SamplePoint[];
}

/** Anteil des Rechenaufwands je Bild, solange sich der Ausschnitt bewegt */
const MOVING_EFFORT = 0.3;
const SPLIT_STEPS = 400;

/**
 * Grenze zwischen den Asymptoten für x → −∞ und x → ∞: Links davon liegt die Kurve überwiegend
 * näher an der ersten, rechts an der zweiten. `x = 0` hat damit nichts zu tun.
 */
function splitBetween(
    f: RealFunction,
    left: RealFunction,
    right: RealFunction,
    { from, to }: Viewport,
): number {
    const xAt = (index: number): number => from + ((to - from) * index) / SPLIT_STEPS;
    let [balance, best] = [0, 0];
    /** Benachbarte Grenzen, die gleich gut passen, etwa in einer Lücke des Definitionsbereichs */
    let [first, last] = [0, 0];
    for (let index = 0; index < SPLIT_STEPS; index += 1) {
        const x = xAt(index + 0.5);
        const y = f(x);
        const preference = Math.abs(y - right(x)) - Math.abs(y - left(x));
        balance += Number.isNaN(preference) ? 0 : Math.sign(preference);
        if (balance > best) [best, first, last] = [balance, index + 1, index + 1];
        else if (balance === best && last === index) last = index + 1;
    }
    return xAt((first + last) / 2);
}

function asymptoteLines(
    asymptotes: readonly Asymptote[],
    f: RealFunction,
    index: number,
    view: Viewport,
): PlotLine[] {
    const lines = asymptotes.map(({ term, side }) => ({ side, value: toFunction(term) }));
    const left = lines.find(({ side }) => side === 'left');
    const right = lines.find(({ side }) => side === 'right');
    const split =
        left === undefined || right === undefined
            ? null
            : splitBetween(f, left.value, right.value, view);
    return lines.flatMap(({ side, value }): PlotLine[] => {
        const from = split !== null && side === 'right' ? split : view.from;
        const to = split !== null && side === 'left' ? split : view.to;
        if (from >= to) return [];
        const curve: Curve = { value, enclose: null, precise: null, blur: 0 };
        return [{ role: 'asymptote', index, points: sampleCurve(curve, { ...view, from, to }) }];
    });
}

function functionLines(
    scene: PlotScene,
    index: number,
    view: Viewport,
    effort: number,
    isMoving: boolean,
): PlotLine[] {
    const { functions, discussions, layers, inspection } = scene;
    const plot = functions[index];
    if (plot === undefined) return [];
    const { value, slope, curvature } = curvesOf(plot);
    const { singularities = [], extrema = [] } = discussions?.[index] ?? {};
    const breaks = singularities.map(({ x }) => x.value);
    const marks = extrema.map(({ x }) => x.value);
    // Knicke von f sind Sprünge von f′.
    const kinks = extrema.filter(({ isKink }) => isKink).map(({ x }) => x.value);
    const jumps = { breaks: [...breaks, ...kinks], effort };
    const sample = isMoving ? movingLineOf : lineOf;
    const lines: PlotLine[] = [
        { role: 'curve', index, points: sample(value, view, { breaks, marks, effort }) },
    ];
    if (layers.first) lines.push({ role: 'first', index, points: sample(slope, view, jumps) });
    if (layers.second)
        lines.push({ role: 'second', index, points: sample(curvature, view, jumps) });
    const point = inspection?.points[index];
    if (layers.tangent && inspection !== null && Number.isFinite(point?.slope)) {
        const { y = NaN, slope: rise = NaN } = point ?? {};
        const points = [view.from, view.to].map((x) => ({ x, y: y + rise * (x - inspection.x) }));
        lines.push({ role: 'tangent', index, points });
    }
    const asymptotes = discussions?.[index]?.asymptotes ?? [];
    return [...lines, ...asymptoteLines(asymptotes, plot.value, index, view)];
}

/**
 * Alle Linien im Ausschnitt, für jede Vergrößerung neu abgetastet; Asymptoten stehen am Ende. Die
 * Linien teilen sich den Rechenaufwand, damit auch volle Bilder zügig erscheinen. Solange sich der
 * Ausschnitt bewegt (`isMoving`), genügt ein schnelleres Bild.
 */
export function linesOf(scene: PlotScene, view: Viewport, isMoving = false): PlotLine[] {
    const { functions, layers } = scene;
    const perFunction = 1 + Number(layers.first) + Number(layers.second);
    const share = (isMoving ? MOVING_EFFORT : 1) / (functions.length * perFunction);
    const lines = functions.flatMap((_, index) =>
        functionLines(scene, index, view, share, isMoving),
    );
    const isAsymptote = ({ role }: PlotLine): boolean => role === 'asymptote';
    return [...lines.filter((line) => !isAsymptote(line)), ...lines.filter(isAsymptote)];
}

const MARGIN = 0.07;

/** Erster Ausschnitt nach „Zeichnen“: das ganze Intervall mit allem, was dort zu sehen sein soll */
export function homeViewOf({ functions, discussions, interval, layers }: PlotScene): Viewport {
    const { min: from, max: to } = interval;
    const extents = functions.flatMap((plot, index) => {
        const { value, slope, curvature } = curvesOf(plot);
        const { extrema = [], inflections = [] } = discussions?.[index] ?? {};
        const marked = [...extrema, ...inflections].map(({ y }) => y.value);
        return [
            extentOf(surveyOf(value, from, to), marked),
            ...(layers.first ? [extentOf(surveyOf(slope, from, to))] : []),
            ...(layers.second ? [extentOf(surveyOf(curvature, from, to))] : []),
        ];
    });
    const { low, high } = chooseHeight(extents.filter((extent) => extent !== null));
    const margin = MARGIN * (high - low);
    return { from, to, low: low - margin, high: high + margin };
}
