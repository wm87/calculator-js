import type { RealFunction } from './compile.ts';

export interface SamplePoint {
    readonly x: number;
    /** `null` unterbricht die Linie. */
    readonly y: number | null;
}

/** Sichtbarer Ausschnitt in Koordinaten der Funktion */
export interface Viewport {
    readonly from: number;
    readonly to: number;
    readonly low: number;
    readonly high: number;
}

export interface Extent {
    readonly low: number;
    readonly high: number;
}

/**
 * Schließt alle Werte auf [from, to] ein: `'undefined'`, wo die Funktion dort beweisbar nirgends
 * reell ist, `null`, wo keine Einschließung gelingt, etwa um einen Pol.
 */
export type Enclose = (from: number, to: number) => Extent | 'undefined' | null;

/** Langsame Auswertung ohne Auslöschung, die auch mit übergroßen Zwischenwerten zurechtkommt */
interface PreciseFunction {
    /** `NaN`, wo die Kurve keinen Wert hat, und `null`, wo auch diese Rechnung ihn nicht findet */
    readonly value: (x: number) => number | null;
    /** Rechenzeit je Stelle, grob geschätzt in Mikrosekunden */
    readonly cost: number;
    /**
     * Grenzen, zwischen denen der wahre Wert und der schnell gerechnete liegen: `NaN`, wo es sicher
     * keinen gibt, und unendlich, wo die Gleitkommarechnung nichts sagt
     */
    readonly boundsAt: (x: number) => Extent;
}

export interface Curve {
    /**
     * Schnelle Auswertung: `NaN` außerhalb des Definitionsbereichs, ±Infinity für zu große Werte.
     * Gibt es `precise`, entscheidet erst das, ob nicht nur ein Zwischenwert zu groß war.
     */
    readonly value: RealFunction;
    /** Ohne Einschließung bleibt es bei Stichproben. */
    readonly enclose: Enclose | null;
    /** Rechenzeit einer Einschließung, grob geschätzt in Mikrosekunden; ohne Angabe ist sie kurz. */
    readonly enclosureCost?: number;
    /** `null`, wenn es nur die Gleitkommarechnung gibt */
    readonly precise: PreciseFunction | null;
    /** Breite im Verhältnis zu |x|, über die ein Differenzenquotient jeden Sprung verschmiert */
    readonly blur: number;
}

/** Stelle mit ihrem Wert; `NaN`, wo es keinen gibt */
export interface Sample {
    readonly x: number;
    readonly y: number;
}

/** Mehr Spalten hat kein Graph. */
export const COLUMNS = 2000;

/** Vielfache davon liegen unregelmäßig und doch gleichmäßig verteilt. */
export const GOLDEN_RATIO = (Math.sqrt(5) - 1) / 2;

export const middleOf = (a: number, b: number): number => a + (b - a) / 2;

export const pairsOf = (samples: readonly Sample[]): (readonly [Sample, Sample])[] =>
    samples.slice(1).map((right, index) => [samples[index] ?? right, right]);

/** Mit bis zu so vielen Mikrosekunden je Einschließung sind Tausende davon schnell gerechnet. */
const QUICK_ENCLOSURE = 40;

/** Anteil der üblichen Zahl von Einschließungen, den eine Kurve mit langem Term sich leisten kann */
export const enclosureShare = ({ enclosureCost = 0 }: Curve): number =>
    Math.min(1, QUICK_ENCLOSURE / enclosureCost);

/** Breite um x, in der ein Differenzenquotient einen Sprung verschmiert */
export const blurAt = ({ blur }: Curve, x: number): number => blur * Math.max(1, Math.abs(x));
