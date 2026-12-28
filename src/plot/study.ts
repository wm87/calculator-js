import type { Value } from '../core/calculus/value.ts';
import {
    discuss,
    searchIntersections,
    withoutResult,
    type Bounds,
    type Discussion,
    type Intersection,
} from '../core/curve/discussion.ts';
import { createPlotFunction } from '../core/curve/plot-function.ts';
import { reportDiscussion, reportIntersections, type ReportSection } from '../core/curve/report.ts';

/** Auftrag für die Kurvendiskussion; Funktionen reisen als Text, denn Code lässt sich nicht senden. */
export interface StudyRequest {
    readonly sources: readonly string[];
    readonly ans: Value | null;
    /** Grenzen des Intervalls, möglichst exakt wie eingegeben */
    readonly from: Value;
    readonly to: Value;
}

/** Schnittpunkt mit den Nummern der beiden Funktionen */
export interface Crossing extends Intersection {
    readonly functions: readonly [number, number];
}

export interface Study {
    readonly discussions: readonly Discussion[];
    /** Abschnitte der Diskussion je Funktion */
    readonly reports: readonly (readonly ReportSection[])[];
    readonly intersections: readonly Crossing[];
    /** Schnittpunkte aller Paare; `null` bei einer einzelnen Funktion */
    readonly shared: ReportSection | null;
}

/** Name einer Funktion: f, bei mehreren f1, f2 … */
export const nameOf = (index: number, count: number): string => (count > 1 ? `f${index + 1}` : 'f');

const FAILED: ReportSection = {
    title: 'Hinweis',
    rows: [],
    empty: 'Die Untersuchung dieser Funktion ist gescheitert.',
};

/** Rechnet weiter, wenn ein einzelner Teil unerwartet scheitert; der Grund steht in der Konsole. */
function attempt<T>(compute: () => T): T | null {
    try {
        return compute();
    } catch (error) {
        console.error('Kurvendiskussion gescheitert:', error);
        return null;
    }
}

/** Untersucht alle Funktionen und ihre Schnittpunkte. Läuft im Worker und kann dauern. */
export function study({ sources, ans, from, to }: StudyRequest): Study {
    const interval: Bounds = { from: from.value, to: to.value, ends: [from, to] };
    const functions = sources.map((source) => createPlotFunction(source, ans));
    const results = functions.map((plot, index) =>
        attempt(() => {
            const discussion = discuss(plot, interval);
            return {
                discussion,
                report: reportDiscussion(discussion, nameOf(index, functions.length)),
            };
        }),
    );
    if (results.every((result) => result === null)) {
        throw new Error('Keine der Funktionen ließ sich untersuchen');
    }
    const pairs = functions.flatMap((a, first) =>
        functions.slice(first + 1).map((b, offset) => {
            const search = attempt(() => searchIntersections(a, b, interval));
            const { points = [], overlaps = [], isComplete = false } = search ?? {};
            const outcome = search?.outcome ?? 'unsettled';
            const second = first + 1 + offset;
            return {
                functions: [first, second] as const,
                names: [nameOf(first, functions.length), nameOf(second, functions.length)] as const,
                points: outcome === 'listed' ? points : outcome === 'crowded' ? null : outcome,
                overlaps,
                isComplete,
            };
        }),
    );
    return {
        discussions: results.map((result) => result?.discussion ?? withoutResult(interval)),
        reports: results.map((result) => result?.report ?? [FAILED]),
        intersections: pairs.flatMap((pair) =>
            pair.points === null || pair.points === 'unsettled'
                ? []
                : pair.points.map((point) => ({ ...point, functions: pair.functions })),
        ),
        shared: pairs.length === 0 ? null : reportIntersections(pairs),
    };
}

/** Stelle aus der Diskussion mit genauem x; `y` ist `NaN`, wo es keinen Punkt gibt. */
export interface Place {
    readonly x: Value;
    readonly y: number;
    /**
     * Werte, die an dieser Stelle schon feststehen, nach der Nummer der Funktion. An der gerundeten
     * Stelle ließen sie sich oft nicht mehr ablesen.
     */
    readonly heights: Heights;
}
export type Heights = ReadonlyMap<number, number>;

/** Alle Punkte einer Funktion, zu denen der Bericht nur die gerundete Stelle nennt */
export function placesOf(discussion: Discussion, index: number): Place[] {
    const pointAt = (x: Value, y: number): Place => ({ x, y, heights: new Map([[index, y]]) });
    return [
        ...discussion.zeros.map(({ x }) => pointAt(x, 0)),
        ...discussion.extrema.map(({ x, y }) => pointAt(x, y.value)),
        ...discussion.inflections.map(({ x, y }) => pointAt(x, y.value)),
        ...discussion.singularities.map(({ x }) => ({ x, y: NaN, heights: new Map() })),
    ];
}

/** Alle Schnittpunkte; an derselben Stelle können sich mehrere Paare treffen. */
export function crossingsOf({ intersections }: Study): Place[] {
    const known = new Map<number, Map<number, number>>();
    for (const { x, y, functions } of intersections) {
        const heights = known.get(x.value) ?? new Map<number, number>();
        for (const index of functions) heights.set(index, y.value);
        known.set(x.value, heights);
    }
    // Nennen mehrere Paare dort verschiedene Reste, gilt für die eigenen Funktionen der eigene.
    return intersections.map(({ x, y, functions }) => ({
        x,
        y: y.value,
        heights: new Map([
            ...(known.get(x.value) ?? []),
            ...functions.map((index) => [index, y.value] as const),
        ]),
    }));
}

/** Kurzfassung für Vorleseprogramme, die das Bild nicht sehen */
export function summarize({ discussions, reports, intersections }: Study): string {
    if (reports.some(([first]) => first?.empty === FAILED.empty)) {
        return 'Graph gezeichnet. Nicht jede Funktion ließ sich untersuchen.';
    }
    const count = (list: (discussion: Discussion) => readonly unknown[]): number =>
        discussions.reduce((total, discussion) => total + list(discussion).length, 0);
    const poles = (discussion: Discussion): readonly unknown[] =>
        discussion.singularities.filter(({ kind }) => kind === 'pole');
    const parts = (
        [
            [count(({ zeros }) => zeros), 'Nullstelle', 'Nullstellen'],
            [count(({ extrema }) => extrema), 'Extrempunkt', 'Extrempunkte'],
            [count(({ inflections }) => inflections), 'Wendepunkt', 'Wendepunkte'],
            [count(poles), 'Polstelle', 'Polstellen'],
            [intersections.length, 'Schnittpunkt', 'Schnittpunkte'],
        ] as const
    )
        .filter(([size]) => size > 0)
        .map(([size, one, many]) => `${size} ${size === 1 ? one : many}`);
    if (discussions.some(({ isIncomplete }) => isIncomplete)) {
        return 'Graph gezeichnet. Im Intervall liegen zu viele besondere Punkte, um sie zu nennen.';
    }
    return parts.length === 0
        ? 'Graph gezeichnet, keine besonderen Punkte gefunden.'
        : `Graph gezeichnet, gefunden: ${parts.join(', ')}.`;
}
