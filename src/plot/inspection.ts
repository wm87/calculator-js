import type { Value } from '../core/calculus/value.ts';
import type { PlotFunction } from '../core/curve/plot-function.ts';
import { evaluateAt, exactlyAt, isMissingAt, type Part } from './evaluate.ts';
import { writeConstant, writeDecimal } from './range.ts';
import type { Drawing } from './reading.ts';
import type { Inspection, PlotLayers } from './scene.ts';
import { nameOf, type Heights } from './study.ts';
import { digitsFor } from './ticks.ts';

/** Bruchteil des Intervalls, den man an der Stelle x noch unterscheiden soll */
const READABLE = 1e-3;
const NONE: Heights = new Map();

type NamedPart = readonly [prime: string, part: Part];

/** Ableitungen zählen zur Ausgabe, sobald sie oder die Tangente zu sehen sind. */
const partsOf = ({ first, second, tangent }: PlotLayers): NamedPart[] => [
    ['', 'value'],
    ...(first || tangent ? ([['′', 'slope']] as const) : []),
    ...(second ? ([['″', 'curvature']] as const) : []),
];

/** Ob die gezeigten Ziffern den Wert bis auf den Rundungsrest einer Gleitkommazahl treffen */
const isPlausible = (y: number, digits: number): boolean =>
    Math.abs(Number(y.toPrecision(digits)) - y) <= 8 * Number.EPSILON * Math.abs(y);

/** Funktionswert; an einer gerundeten Stelle gilt der, den die Diskussion für die wahre gefunden hat. */
function valueOf(plot: PlotFunction, index: number, x: Value, heights: Heights): number {
    const known = x.exact === null ? heights.get(index) : undefined;
    return known === undefined || Number.isNaN(known) ? evaluateAt(plot, 'value', x) : known;
}

/**
 * Werte aller Funktionen an der Stelle x: `f(√2)=2`, `f′(√2)≈2.82843`. Ein Gleichheitszeichen steht
 * nur, wenn Stelle und Wert genau so dastehen. Fehlt ein Wert, steht da, was darüber bewiesen ist.
 */
export function describeValues(
    { functions, range }: Drawing,
    layers: PlotLayers,
    x: Value,
    heights: Heights = NONE,
): string[] {
    // Weit draußen unterscheiden sich Stellen und Werte erst in späteren Ziffern.
    const digits = digitsFor(x.value, READABLE * (range.max - range.min));
    const place = writeConstant(x, digits);
    const describe = (plot: PlotFunction, index: number, [prime, part]: NamedPart): string => {
        const name = `${nameOf(index, functions.length)}${prime}`;
        const y = part === 'value' ? valueOf(plot, index, x, heights) : evaluateAt(plot, part, x);
        if (!Number.isFinite(y)) {
            const reason = isMissingAt(plot, part, x) ? 'nicht definiert' : 'nicht bestimmbar';
            const at = place.isExact ? place.text : `≈${place.text}`;
            return `${name}(${at}) ${Number.isNaN(y) ? reason : 'zu groß'}`;
        }
        // Den genauen Wert auszurechnen lohnt sich nur, wo ein Gleichheitszeichen in Frage kommt.
        const isCandidate = place.isExact && isPlausible(y, digits);
        const { text, isExact } = writeDecimal(
            y,
            digits,
            isCandidate ? exactlyAt(plot, part, x) : null,
        );
        return `${name}(${place.text})${isExact ? '=' : '≈'}${text}`;
    };
    return functions.flatMap((plot, index) =>
        partsOf(layers).map((part) => describe(plot, index, part)),
    );
}

/** Dieselbe Stelle für den Graphen; die Steigung kostet Zeit und dient nur der Tangente. */
export const inspectionAt = (
    { functions }: Drawing,
    { tangent }: PlotLayers,
    x: Value,
    heights: Heights = NONE,
): Inspection => ({
    x: x.value,
    points: functions.map((plot, index) => ({
        y: valueOf(plot, index, x, heights),
        slope: tangent ? evaluateAt(plot, 'slope', x) : NaN,
    })),
});
