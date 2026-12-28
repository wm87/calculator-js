import { number } from '../core/calculus/term.ts';
import { fromTerm, toRational } from '../core/calculus/value.ts';
import { SMALLEST_NORMAL } from '../core/exact/rational.ts';
import type { Value } from '../core/matrix/evaluate.ts';
import { boundOf, isRational, rounded, type Entry, type Rounded } from '../core/matrix/field.ts';
import { formatForEditing } from '../core/matrix/format.ts';
import type { Session } from '../views/session.ts';

/**
 * So kleine Werte haben als Gleitkommazahl nur noch wenige Ziffern oder keine: Ohne die Schranke
 * hielten die anderen Modi 2^(−1100) für null. Neben Größerem weggehoben ist ≈ 0 dagegen richtig.
 */
const isLost = (entry: Rounded): boolean => entry.error > 0 && boundOf(entry) < SMALLEST_NORMAL;

/**
 * ANS in MAT. Eine Zahl steht allen Modi bereit. Mit einer Matrix rechnet nur MAT weiter, und nur
 * MAT kennt die Fehlerschranke; ohne sie bekäme ≈ 1E-14 beim nächsten Schritt erfundene Ziffern.
 */
export class MatrixAns {
    readonly #session: Session;
    /** Eigenes letztes Ergebnis; es gilt, bis irgendein Modus ein neues hat. */
    #own: { readonly value: Value; readonly result: number } | null = null;

    constructor(session: Session) {
        this.#session = session;
    }

    /** Zahlen anderer Modi sind exakt, wenn sie ein Bruch sind, sonst gerundet. */
    get value(): Value | null {
        const { ans, resultCount } = this.#session;
        if (this.#own?.result === resultCount) return this.#own.value;
        if (ans === null) return null;
        const value = toRational(ans) ?? (Number.isFinite(ans.value) ? rounded(ans.value) : null);
        return value === null ? null : { type: 'scalar', value };
    }

    get scalar(): Entry | null {
        const { value } = this;
        return value?.type === 'scalar' ? value.value : null;
    }

    save(value: Value | null): void {
        const entry = value?.type === 'scalar' ? value.value : null;
        if (entry === null) this.#session.ans = null;
        else if (isRational(entry)) this.#session.ans = fromTerm(number(entry));
        else {
            this.#session.storeNumber(isLost(entry) ? null : { value: entry.value, exact: null });
        }
        this.#own = value === null ? null : { value, result: this.#session.resultCount };
    }

    reset(): void {
        this.#own = null;
    }

    /**
     * Zahl für eine Zelle; „Ans“ hieße dort nach jedem Ergebnis etwas anderes. In Klammern, denn mit
     * ^2 dahinter wäre 5/2 sonst 5/4, und neben einer Ziffer entstünde eine andere Zahl.
     */
    writeInto(cell: HTMLInputElement | null): string | null {
        const { scalar } = this;
        if (scalar === null || cell === null) return null;
        const written = formatForEditing(scalar);
        const isWhole = cell.selectionStart === 0 && cell.selectionEnd === cell.value.length;
        return isWhole && /^≈?[\d.]+$/.test(written) ? written : `(${written})`;
    }
}
