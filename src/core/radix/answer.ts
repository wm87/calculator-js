import { preciseDecimal } from '../calculus/precise.ts';
import { number } from '../calculus/term.ts';
import { fromRounded, fromTerm, toRational, type Value } from '../calculus/value.ts';
import { absolute, fromNumber, multiply, rational, type Rational } from '../exact/rational.ts';

/** Zahl für BIN, das nur mit Brüchen rechnet */
export interface Answer {
    readonly value: Rational;
    /** So weit liegt der wahre Wert höchstens daneben; `null`, wenn `value` genau ist */
    readonly error: Rational | null;
}

/** Eine quad-Zahl hat 113 Bit, also 35 Ziffern. Der Rest gleicht aus, was beim Rechnen verloren geht. */
const PRECISE_DIGITS = 50;
/**
 * Eine Gleitkommazahl liegt schon beim Runden um bis zu 10⁻¹⁶ ihres Werts daneben; nach einer
 * Näherungsrechnung kommen einige Einheiten der letzten Stelle hinzu.
 */
const DOUBLE_DIGITS = 15;

const roundedTo = (value: Rational, digits: number): Answer => ({
    value,
    error: multiply({ n: absolute(value.n), d: value.d }, rational(1n, 10n ** BigInt(digits))),
});

/** Ein ANS wird mit jedem Tastendruck gelesen; viele Ziffern zu bestimmen kostet Zeit. */
const known = new WeakMap<Value, Answer | null>();

function convert(ans: Value): Answer | null {
    const exact = toRational(ans);
    if (exact !== null) return { value: exact, error: null };
    const precise = ans.exact === null ? null : preciseDecimal(ans.exact, PRECISE_DIGITS);
    if (precise !== null) return roundedTo(precise, PRECISE_DIGITS);
    return Number.isFinite(ans.value) ? roundedTo(fromNumber(ans.value), DOUBLE_DIGITS) : null;
}

/** Liest ANS als Bruch. √2 und π sind keine und gehen gerundet ein, so genau wie sie bekannt sind. */
export function readAnswer(ans: Value | null): Answer | null {
    if (ans === null) return null;
    const stored = known.get(ans);
    if (stored !== undefined) return stored;
    const answer = convert(ans);
    known.set(ans, answer);
    return answer;
}

/**
 * Ergebnis als ANS für die anderen Modi. Ein gerundetes geben Gleitkommazahlen nur ungefähr wieder,
 * jenseits ihres Bereichs gar nicht; dann kommt `null`.
 */
export const toValue = ({ value, error }: Answer): Value | null =>
    error === null ? fromTerm(number(value)) : fromRounded(value);
