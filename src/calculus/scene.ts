import { withBudget } from '../core/budget.ts';
import type { Curve as ReportCurve, Graph, Subject } from '../core/calculus/reports.ts';
import { hasSpecialFunction } from '../core/calculus/term.ts';
import { singularPointsIn, TooManyZeros, type Interval } from '../core/calculus/zeros.ts';
import {
    sampleCurve,
    type Curve,
    type Extent,
    type SamplePoint,
    type Viewport,
} from '../core/curve/sampling.ts';
import { curveOf } from '../plot/curves.ts';
import { frameArea, frameFunction, frameTangent, within } from './frame.ts';
import { chooseVisibleHeight } from './height.ts';

export interface SceneLine {
    readonly label: string;
    readonly role: ReportCurve['role'];
    readonly points: readonly SamplePoint[];
}

/** Alles, was der Graph zeigt */
export interface CalculusScene {
    readonly view: Viewport;
    readonly lines: readonly SceneLine[];
    /** Rand der eingefärbten Fläche; zwischen ihm und der x-Achse liegt sie. */
    readonly area: readonly SamplePoint[];
    /** Ob eine der eingegebenen Grenzen außerhalb des Bilds liegt */
    readonly isAreaCut: boolean;
    readonly point: { readonly x: number; readonly y: number } | null;
}

const MARGIN = 0.07;

/** Übliche Terme brauchen einen Bruchteil; bei tan(tan(tan(x))) lohnt sich mehr nicht. */
const BREAK_STEPS = 50_000;

/** Pole und Sprünge, an denen die Linie abreißt; sind es zu viele, findet sie das Abtasten selbst. */
const breaksOf = ({ term }: ReportCurve, view: Interval): readonly number[] =>
    withBudget(
        BREAK_STEPS,
        () => {
            try {
                return singularPointsIn(term, view).map(({ value }) => value);
            } catch (error) {
                if (error instanceof TooManyZeros) return [];
                throw error;
            }
        },
        () => [],
    );

/**
 * Kurve für die Suche nach dem Ausschnitt. Werte von Si oder Ei mit vielen Stellen sind weit draußen
 * zu teuer, und ihre Gleitkommawerte genügen dafür.
 */
const roughly = (curve: Curve, { term }: ReportCurve): Curve =>
    hasSpecialFunction(term) ? { ...curve, precise: null } : curve;

const middleHalf = ({ from, to }: Interval): Interval => ({
    from: from + (to - from) / 4,
    to: to - (to - from) / 4,
});

/** Abschnitt, dessen Werte ganz ins Bild gehören */
function focusOf(subject: Subject, frame: Interval): Interval {
    switch (subject.type) {
        case 'function':
            return frame;
        case 'area':
            return subject.from === subject.to ? frame : within(subject, frame);
        case 'tangent':
            // Weiter außen läuft eine steile Kurve aus dem Bild, sonst ginge die Tangente unter.
            return middleHalf(frame);
    }
}

function frameOf(subject: Subject, [f, tangent]: readonly Curve[]): Interval {
    if (f === undefined) return { from: 0, to: 0 };
    switch (subject.type) {
        case 'function':
            return frameFunction(f, subject.domain);
        case 'area':
            return frameArea(f, subject);
        case 'tangent':
            return frameTangent(f, subject.x, tangent?.value ?? null);
    }
}

function withMargin({ low, high }: Extent): Extent {
    const margin = MARGIN * (high - low);
    return { low: low - margin, high: high + margin };
}

/**
 * Anteil der Bildbreite, unter dem zwei Punkte sicher in derselben Pixelspalte liegen. An Polen und
 * senkrechten Tangenten häufen sie sich; Chart.js füllte dann jeden Abschnitt dazwischen einzeln,
 * und aus den blassen Flächen übereinander würde eine deckende.
 */
const SAME_COLUMN = 1e-6;

/** Lässt Punkte weg, deren Nachfolger in derselben Spalte liegt; Lücken und das Ende bleiben. */
function thinOut(points: readonly SamplePoint[], width: number): readonly SamplePoint[] {
    return points.filter(({ x, y }, index) => {
        const next = points[index + 1];
        if (y === null || next === undefined || next.y === null) return true;
        return next.x - x > SAME_COLUMN * width;
    });
}

/** Schneidet die Fläche aus dem gezeichneten Linienzug, damit beide denselben Rand haben. */
function areaUnder(
    points: readonly SamplePoint[],
    { from, to }: Interval,
    view: Viewport,
): readonly SamplePoint[] {
    const inside = points.filter(({ x }) => x >= from && x <= to);
    const drawn = inside.filter(({ y }) => y !== null);
    const [first, last] = [drawn[0], drawn.at(-1)];
    if (first === undefined || last === undefined) return [];
    // An einem Pol und wo der Linienzug ausgedünnt ist, fehlt der Punkt genau auf der Grenze.
    const outline = [{ x: from, y: first.y }, ...inside, { x: to, y: last.y }];
    return thinOut(outline, view.to - view.from);
}

/** Senkrechte Tangente, höher als das Bild */
function verticalLine(x: number, { low, high }: Extent): SceneLine {
    const height = high - low;
    const points = [low - height, high + height].map((y) => ({ x, y }));
    return { label: 'Tangente', role: 'secondary', points };
}

/** Was der Graph zeigt; `null`, wenn es im Ausschnitt nichts zu sehen gibt */
export function sceneOf({ curves, subject }: Graph): CalculusScene | null {
    const [main] = curves;
    if (main === undefined) return null;
    const sampled = curves.map(({ term, conditions }) => curveOf(term, conditions));
    const rough = sampled.map((curve, index) => roughly(curve, curves[index] ?? main));
    const frame = frameOf(subject, rough);
    if (!Number.isFinite(frame.to - frame.from) || frame.from >= frame.to) return null;
    const area =
        subject.type === 'area' && subject.from < subject.to ? within(subject, frame) : null;
    const focus = focusOf(subject, frame);
    const view: Viewport = { ...frame, ...withMargin(chooseVisibleHeight(subject, focus, rough)) };
    const marks =
        subject.type === 'tangent' ? [subject.x] : area === null ? [] : [area.from, area.to];
    const lines = sampled.map((curve, index): SceneLine => {
        const { label, role } = curves[index] ?? main;
        const breaks = breaksOf(curves[index] ?? main, frame);
        const effort = 1 / sampled.length;
        return { label, role, points: sampleCurve(curve, view, { breaks, marks, effort }) };
    });
    const isSeen = ({ y }: SamplePoint): boolean => y !== null && y >= view.low && y <= view.high;
    if (!lines.some(({ points }) => points.some(isSeen))) return null;
    const isVertical = subject.type === 'tangent' && subject.isVertical;
    return {
        view,
        lines: isVertical ? [...lines, verticalLine(subject.x, view)] : lines,
        area: area === null ? [] : areaUnder(lines[0]?.points ?? [], area, view),
        isAreaCut:
            subject.type === 'area' &&
            [subject.from, subject.to].some(
                (x) => Number.isFinite(x) && (x < view.from || x > view.to),
            ),
        point: subject.type === 'tangent' ? { x: subject.x, y: subject.y } : null,
    };
}
