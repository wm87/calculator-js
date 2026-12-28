import type { Value } from '../core/calculus/value.ts';
import { CalculatorError, toUserMessage } from '../core/errors.ts';
import type { AngleUnit } from '../core/expression/evaluator.ts';

const NOT_A_NUMBER = 'Das letzte Ergebnis ist keine einzelne Zahl.';
const NOT_DETERMINED = 'ANS lässt sich hier nicht genau genug bestimmen.';
const TOO_LARGE = 'ANS ist hier zu groß.';
const OUT_OF_RANGE = 'Das letzte Ergebnis ist für ANS zu groß oder zu klein.';

/**
 * Gemeinsamer Zustand der Modi. Jeder Modus schreibt jedes Ergebnis nach `ans`, auch `null`, wenn
 * es keine einzelne Zahl ist. So setzt keiner eine Zahl ein, die längst überholt ist.
 */
export class Session {
    angleUnit: AngleUnit = 'DEG';
    #ans: Value | null = null;
    #resultCount = 0;
    /** Warum das letzte Ergebnis kein ANS ist */
    #reason = NOT_A_NUMBER;

    /**
     * Letztes Ergebnis mit voller Genauigkeit. `value` ist ±∞, wenn die Zahl nur exakt bekannt und
     * für eine Gleitkommazahl zu groß ist, etwa bei 200!.
     */
    get ans(): Value | null {
        return this.#ans;
    }

    set ans(value: Value | null) {
        const isKnown = value !== null && (value.exact !== null || Number.isFinite(value.value));
        this.#ans = isKnown ? value : null;
        this.#reason = NOT_A_NUMBER;
        this.#resultCount += 1;
    }

    /**
     * Schreibt eine Zahl nach `ans`; `null` heißt hier, dass sie nur gerundet bekannt ist und in keine
     * Gleitkommazahl passt.
     */
    storeNumber(value: Value | null): void {
        this.ans = value;
        if (value === null) this.#reason = OUT_OF_RANGE;
    }

    /** Kennung des letzten Ergebnisses. Zwei gleiche Zahlen sind trotzdem zwei Ergebnisse. */
    get resultCount(): number {
        return this.#resultCount;
    }

    reset(): void {
        this.angleUnit = 'DEG';
        this.#ans = null;
        this.#resultCount = 0;
    }

    /** Meldung zu einem erwarteten Fehler; fehlt ANS, sagt sie auch, warum. */
    explain(error: unknown): string {
        const isMissing = error instanceof CalculatorError && error.code === 'ans-unavailable';
        if (!isMissing || this.#resultCount === 0) return toUserMessage(error);
        if (this.#ans === null) return this.#reason;
        // Es gibt ein Ergebnis, aber der Modus rechnet nur mit Gleitkommazahlen.
        return Number.isNaN(this.#ans.value) ? NOT_DETERMINED : TOO_LARGE;
    }
}
