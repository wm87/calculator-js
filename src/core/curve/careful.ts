import { spentSteps } from '../budget.ts';
import type { RealFunction } from './compile.ts';
import { COLUMNS, GOLDEN_RATIO, type Curve } from './curve.ts';

/** So viele Mikrosekunden dürfen die genauen Auswertungen eines Bilds zusammen etwa dauern. */
export const PRECISE_EFFORT = 250_000;
/** Bleibt ein Wert offen, wurde er vergeblich mit immer mehr Stellen gerechnet. */
const FUTILE_FACTOR = 10;
/** Ungenauere Werte, als Anteil der Höhe, fehlen besser, als dass sie wie eine Spitze aussehen. */
const ACCEPTABLE = 0.02;
/** In so viele Streifen zerfällt das Intervall; für jeden zeigt eine Probe, ob sich genaue Werte lohnen. */
const ZONES = 30;
/** Schwankt eine Kurve schon in einer Bildspalte um diesen Anteil der Höhe, füllt sie ein Band. */
const BAND = 0.1;

/** Was auf einem Bild zu sehen ist und wie genau es stimmen muss */
export interface Frame {
    readonly from: number;
    readonly to: number;
    /** Höhe des Werts im Bild; weit außerhalb liegende sind gekürzt. */
    readonly heightOf: (y: number) => number;
    readonly height: number;
    /** Kleinere Fehler sind auf dem Bild nicht zu sehen. */
    readonly tolerance: number;
}

/**
 * Wertet eine Kurve aus und rechnet dort genau, wo Auslöschung den Verlauf sichtbar verfälscht,
 * etwa bei (1 − cos x)/x² dicht neben 0, und wo Zwischenwerte zu groß sind wie in eˣ/(1 + eˣ). Der
 * Aufwand ist gezählt, nicht gemessen, damit dasselbe Bild überall gleich aussieht.
 */
export class CarefulEvaluator {
    readonly #curve: Curve;
    readonly #frame: Frame;
    /** Streifen, in denen auch genaue Werte keine Linie ergeben */
    readonly #bands: readonly boolean[];
    #remaining: number;

    constructor(curve: Curve, frame: Frame, effort = PRECISE_EFFORT) {
        this.#curve = curve;
        this.#frame = frame;
        this.#remaining = effort;
        this.#bands =
            curve.precise === null
                ? []
                : Array.from({ length: ZONES }, (_, index) => this.#isBand(index));
    }

    /** Wert der Kurve; `null`, wenn er offen bleibt oder der Aufwand dafür nicht mehr reicht */
    decide(x: number): number | null {
        const rough = this.#curve.value(x);
        if (this.#isOpen(rough)) return this.#precisely(x);
        if (!this.#isBlurred(x)) return rough;
        const precise = this.#precisely(x);
        if (precise !== null) return precise;
        return this.#errorAt(x) <= ACCEPTABLE * this.#frame.height ? rough : null;
    }

    /** Wie `decide`; offene Stellen gelten als Lücken. */
    readonly value: RealFunction = (x) => this.decide(x) ?? NaN;

    /** Ob die Gleitkommarechnung bei x jeden Wert für möglich hält, wie dicht neben einem Pol */
    isBlind(x: number): boolean {
        return this.#errorAt(x) >= 2 * this.#frame.height;
    }

    /** Ob bei x nur die genaue Rechnung zählt */
    needsPrecision(x: number): boolean {
        return this.#isBlurred(x) || this.#isOpen(this.#curve.value(x));
    }

    /**
     * `y`, wenn es bis auf `tolerance` stimmt, sonst der genaue Wert; `null`, wenn auch die
     * genaue Rechnung ihn nicht kennt, etwa im Abstand 10⁻⁴⁰ von einer Lücke
     */
    confirm(x: number, y: number, tolerance: number): number | null {
        if (this.#curve.precise === null) return y;
        if (this.#curve.value(x) === y && this.#errorAt(x) <= tolerance) return y;
        const precise = this.#precisely(x);
        if (precise === null || Number.isNaN(precise)) return null;
        const { heightOf } = this.#frame;
        return Math.abs(heightOf(precise) - heightOf(y)) <= tolerance ? y : precise;
    }

    #isOpen(rough: number): boolean {
        return Math.abs(rough) === Infinity && this.#curve.precise !== null;
    }

    /** Höhe im Bild, um die der Gleitkommawert bei x danebenliegen kann */
    #errorAt(x: number): number {
        const { low, high } = this.#curve.precise?.boundsAt(x) ?? { low: NaN, high: NaN };
        // Wo es sicher keinen Wert gibt, ist auch keiner falsch.
        return Number.isNaN(low) ? 0 : this.#frame.heightOf(high) - this.#frame.heightOf(low);
    }

    /** Ob die Gleitkommarechnung bei x sichtbar falsch sein kann und genaue Werte dort helfen */
    #isBlurred(x: number): boolean {
        const { from, to, tolerance } = this.#frame;
        const index = Math.floor(((x - from) / (to - from)) * ZONES);
        const isBand = this.#bands[Math.min(Math.max(index, 0), ZONES - 1)] ?? true;
        return !isBand && this.#errorAt(x) > tolerance;
    }

    /** `null`, wenn es keine genaue Rechnung gibt, sie nichts ergibt oder ihr Aufwand verbraucht ist */
    #precisely(x: number): number | null {
        const { precise } = this.#curve;
        if (precise === null || this.#remaining < precise.cost) return null;
        const before = spentSteps();
        const y = precise.value(x);
        const estimate = y === null ? FUTILE_FACTOR * precise.cost : precise.cost;
        // Reihen wie die von Ei(1000) dauern weit länger, als sich vorher schätzen lässt.
        this.#remaining -= Math.max(estimate, spentSteps() - before);
        return y;
    }

    /**
     * Genau zu rechnen hilft nur, wenn dabei eine Linie herauskommt. Bei sin(e^x) ist die Rundung
     * erst dort zu sehen, wo die Kurve in jeder Bildspalte viele Male schwingt.
     */
    #isBand(zone: number): boolean {
        const { from, to, heightOf, height, tolerance } = this.#frame;
        const share = 0.2 + 0.6 * ((zone * GOLDEN_RATIO) % 1);
        const x = from + ((to - from) * (zone + share)) / ZONES;
        if (this.#errorAt(x) <= tolerance) return false;
        const y = heightOf(this.#precisely(x) ?? NaN);
        const column = (to - from) / COLUMNS;
        return [0.31, 0.77].some((part) => {
            const beside = heightOf(this.#precisely(x + part * column) ?? NaN);
            return !(Math.abs(beside - y) <= BAND * height);
        });
    }
}
