import { isInside, OPEN } from './codes.ts';
import type { Reference } from './reference.ts';
import { magnification } from './region.ts';
import type { Scene } from './scene.ts';

const MAX_ITERATIONS = 20_000_000;
/** So viele Umläufe braucht ein Punkt im Inneren, bis sein Zyklus feststeht. */
const TURNS = 300;

/** Je tiefer der Ausschnitt, desto mehr Iterationen braucht der Rand, um Struktur zu zeigen. */
export function initialLimit({ fractal, region }: Scene, reference: Reference | null): number {
    const depth = Math.log2(Math.max(1, magnification(fractal, region)));
    const usual = Math.round(500 + 200 * depth);
    if (reference === null) return usual;
    const { main, period } = reference;
    const escape = main.isEscaped ? 3 * main.last : 0;
    return Math.min(MAX_ITERATIONS, Math.max(usual, escape, TURNS * (period ?? 0)));
}

/** Vorschau eines Bildes, gerechnet bis zur Grenze `limit` */
export interface Draft {
    readonly limit: number;
    readonly values: Float64Array;
}

/** Vorschau, deren Grenze für das Bild gilt, und was darüber noch zu holen wäre */
export interface Choice {
    readonly draft: Draft;
    /** Höchste ausprobierte Grenze */
    readonly triedLimit: number;
    /** Anteil der Punkte, den sie gegenüber der gewählten noch entscheidet */
    readonly gain: number;
}

/**
 * So oft wird die Grenze vervierfacht, ohne dass ein einziger Punkt entschieden ist. In
 * Siegel-Scheiben und parabolischen Becken bleibt das bei jeder Grenze so.
 */
const MAX_FRUITLESS = 3;
/** Bis zu so vielen Schritten je Bildpunkt fallen unentschiedene Punkte nicht ins Gewicht. */
const CHEAP_STEPS = 4096;
/** Anteil der offenen Punkte, den eine höhere Grenze sonst entscheiden muss */
const LEAST_GAIN = 0.1;

const countOpen = (values: Float64Array): number =>
    values.reduce((count, value) => count + Number(value === OPEN), 0);

/** Entscheidet nach der letzten Vorschau: Entweder gilt eine davon, oder es folgt eine mit dieser Grenze. */
export function judge(earlier: readonly Draft[], last: Draft): Choice | number {
    const open = countOpen(last.values);
    const choose = (draft: Draft): Choice => ({
        draft,
        triedLimit: last.limit,
        gain: (countOpen(draft.values) - open) / last.values.length,
    });
    const deeper = deeperLimit(last);
    if (open === last.values.length) {
        // Hat auch die höchste Grenze nichts entschieden, zeigt die niedrigste dasselbe Bild.
        const isFutile = deeper === null || earlier.length >= MAX_FRUITLESS;
        return isFutile ? choose(earlier[0] ?? last) : deeper;
    }
    const [before, previous] = earlier.slice(-2);
    if (before !== undefined && previous !== undefined) {
        if (!isWorthwhile(before, previous, last)) return choose(previous);
    }
    return deeper ?? choose(last);
}

/**
 * Neue Grenze, falls die bisherige noch Struktur verschluckt: Dann entkommen viele Punkte erst
 * kurz davor, oder noch gar keiner.
 */
function deeperLimit({ limit, values }: Draft): number | null {
    let [open, escaped, late] = [0, 0, 0];
    for (const value of values) {
        if (value === OPEN) open += 1;
        else if (!isInside(value)) {
            escaped += 1;
            if (value > limit / 2) late += 1;
        }
    }
    const isCut = late > 0.002 * escaped || (escaped === 0 && open === values.length);
    if (open === 0 || !isCut || limit >= MAX_ITERATIONS) return null;
    return Math.min(MAX_ITERATIONS, limit * 4);
}

/**
 * Hat sich die letzte Vervierfachung gelohnt? Jeder offene Punkt kostet alle Schritte bis zur Grenze.
 * In den chaotischen Bereichen des Burning Ship bleiben viele bei jeder Grenze offen, und irgendwann
 * entscheidet jede Stufe weniger als die vorige. Eine frühe bringt manchmal fast nichts und erst die
 * nächste mehr; solange der Gewinn zunimmt, geht es deshalb weiter. Gezählt wird je Punkt, damit ein
 * großes Bild dieselbe Grenze bekommt wie ein kleines.
 */
function isWorthwhile(before: Draft, previous: Draft, last: Draft): boolean {
    const steps = (countOpen(last.values) * last.limit) / last.values.length;
    return (
        steps <= CHEAP_STEPS ||
        gainOf(previous, last) >= Math.min(LEAST_GAIN, gainOf(before, previous))
    );
}

/** Anteil der offenen Punkte, die erst die höhere Grenze entscheidet */
const gainOf = (lower: Draft, higher: Draft): number =>
    1 - countOpen(higher.values) / countOpen(lower.values);
