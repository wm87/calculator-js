import { operator, row, text, toText, writeTerm, type Notation } from '../calculus/notation.ts';
import { writeDecimal } from '../calculus/reports.ts';
import { costOf } from '../calculus/simplify.ts';
import { isNumber, subtermsOf, type Term } from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import { displayRational, formatRational, isExactWith, toSuperscript } from '../exact/decimal.ts';
import { factorize } from '../exact/factorization.ts';
import {
    absolute,
    add,
    fromNumber,
    multiply,
    negate,
    rational,
    type Rational,
} from '../exact/rational.ts';
import { formatNumber } from '../number-format.ts';
import { expand } from '../radix/positional.ts';
import { floorOf } from './exact.ts';

export interface Presentation {
    readonly main: Notation;
    /** Dezimalwert, wenn das Ergebnis exakt als Bruch oder Wurzel dasteht */
    readonly approximation: Notation | null;
    /** Zum Weiterrechnen in der Eingabezeile */
    readonly plain: string;
}

export interface Detail {
    readonly label: string;
    readonly content: Notation;
}

const DIGITS = 12;
/** Ganze Zahlen bis zu dieser Länge stehen vollständig da. */
const MAX_WHOLE_LENGTH = 30;
const MAX_FRACTION_LENGTH = 18;
const MAX_EXACT_COST = 16;
const MAX_FACTORED = 10n ** 12n;

const numeral = (content: string): Notation => ({ type: 'number', text: content });

function isShortFraction({ n, d }: Rational): boolean {
    return `${absolute(n)}${d}`.length <= MAX_FRACTION_LENGTH;
}

const isAlgebraic = ({ type }: Term): boolean => type !== 'function';

/** Wurzeln, π, e und ln(5) sind lesbar, sin(0.3) bleibt besser eine Dezimalzahl. */
function isClosedForm(term: Term, maximum: number): boolean {
    return (
        costOf(term) <= maximum &&
        subtermsOf(term).every((part) => {
            if (part.type === 'power') {
                return isNumber(part.exponent) && subtermsOf(part.base).every(isAlgebraic);
            }
            return part.type !== 'function' || (part.name === 'ln' && isNumber(part.argument));
        })
    );
}

function presentRational(value: Rational): Presentation {
    const isWhole = value.d === 1n && String(absolute(value.n)).length <= MAX_WHOLE_LENGTH;
    if (isWhole) {
        const digits = String(value.n);
        return { main: numeral(digits.replace('-', '−')), approximation: null, plain: digits };
    }
    const plain = formatRational(value, DIGITS);
    const decimal = numeral(displayRational(value, DIGITS));
    if (isExactWith(value, DIGITS)) return { main: decimal, approximation: null, plain };
    if (value.d !== 1n && isShortFraction(value)) {
        return { main: writeTermOf(value), approximation: decimal, plain };
    }
    return { main: row(operator('≈ '), decimal), approximation: null, plain };
}

const writeTermOf = (value: Rational): Notation => {
    const fraction: Notation = {
        type: 'fraction',
        numerator: numeral(String(absolute(value.n))),
        denominator: numeral(String(value.d)),
    };
    return value.n < 0n ? row(operator('−'), fraction) : fraction;
};

/** Wie das Ergebnis gezeigt wird: endliche Dezimalzahl, sonst Bruch oder Wurzel mit Näherung */
export function present({ value, exact }: Value, maximumCost = MAX_EXACT_COST): Presentation {
    if (exact !== null && isNumber(exact)) return presentRational(exact.value);
    const plain = formatNumber(value);
    const decimal = writeDecimal(value);
    if (exact !== null && isClosedForm(exact, maximumCost)) {
        return { main: writeTerm(exact), approximation: decimal, plain };
    }
    return { main: row(operator('≈ '), decimal), approximation: null, plain };
}

/** Entfernt ein führendes ≈, wenn das Zeichen schon als Verknüpfung dasteht. */
function splitApproximation(part: Notation): readonly [isRounded: boolean, content: Notation] {
    if (part.type !== 'row') return [false, part];
    const [first, ...rest] = part.items;
    if (first === undefined) return [false, part];
    if (first.type === 'operator' && first.symbol === '≈ ') return [true, row(...rest)];
    const [isRounded, content] = splitApproximation(first);
    return [isRounded, isRounded ? row(content, ...rest) : part];
}

/** Gleichungskette; gerundete Glieder stehen hinter ≈ statt hinter =. */
export function chain(...parts: readonly Notation[]): Notation {
    return row(
        ...parts.flatMap((part, index) => {
            if (index === 0) return [part];
            const [isRounded, content] = splitApproximation(part);
            return [operator(isRounded ? ' ≈ ' : ' = '), content];
        }),
    );
}

/** Ergebnis in einer Zeile: `1/3 ≈ 0.333333333333` */
export function presentationText({ main, approximation }: Presentation): string {
    return approximation === null ? toText(main) : `${toText(main)} ≈ ${toText(approximation)}`;
}

function mixedNumber(value: Rational): Notation | null {
    const magnitude = { n: absolute(value.n), d: value.d };
    const whole = magnitude.n / magnitude.d;
    if (value.d === 1n || whole === 0n || !isShortFraction(value)) return null;
    const rest = rational(magnitude.n % magnitude.d, magnitude.d);
    return row(
        ...(value.n < 0n ? [operator('−')] : []),
        numeral(String(whole)),
        text(' '),
        writeTermOf(rest),
    );
}

function primeFactors(n: bigint): Notation | null {
    const magnitude = absolute(n);
    if (magnitude < 4n || magnitude > MAX_FACTORED) return null;
    const factors = [...factorize({ n: magnitude, d: 1n })];
    const [first] = factors;
    if (factors.length === 1 && first?.[1] === 1n) return text('Primzahl');
    const written = factors.map(
        ([prime, count]) => `${prime}${count === 1n ? '' : toSuperscript(Number(count))}`,
    );
    return numeral(`${n < 0n ? '−' : ''}${written.join(' · ')}`);
}

/** Zehnerpotenz mit durch drei teilbarem Exponenten: 47·10³ */
function engineering(value: Rational): Notation | null {
    if (value.n === 0n) return null;
    const magnitude = Math.floor(Math.log10(Math.abs(Number(formatRational(value, 6)))));
    const exponent = 3 * Math.floor(magnitude / 3);
    if (exponent === 0 || !Number.isFinite(exponent)) return null;
    const scale = 10n ** BigInt(Math.abs(exponent));
    const mantissa = multiply(value, exponent > 0 ? rational(1n, scale) : rational(scale));
    return numeral(`${displayRational(mantissa, DIGITS)}·10${toSuperscript(exponent)}`);
}

/** Winkel in Grad, Minuten und Sekunden, zugleich Stunden, Minuten und Sekunden */
export function writeSexagesimal(value: Rational): Notation {
    const magnitude = { n: absolute(value.n), d: value.d };
    // Auf Tausendstelsekunden runden, damit 59.9999 nicht als 60 erscheint.
    const thousandths = floorOf(add(multiply(magnitude, rational(3_600_000n)), rational(1n, 2n)));
    const seconds = rational(thousandths % 60_000n, 1000n);
    const minutes = (thousandths / 60_000n) % 60n;
    const degrees = thousandths / 3_600_000n;
    const sign = value.n < 0n ? '−' : '';
    return numeral(`${sign}${degrees}° ${minutes}′ ${formatRational(seconds)}″`);
}

function sexagesimal(value: Rational): Notation | null {
    const isUseful = value.d !== 1n && Math.abs(Number(value.n / value.d)) <= 1e6;
    return isUseful ? writeSexagesimal(value) : null;
}

/** Bester Näherungsbruch mit kleinem Nenner aus der Kettenbruchentwicklung */
function nearbyFraction(value: Rational): Rational | null {
    let [n, d] = [absolute(value.n), value.d];
    let [previous, current] = [rational(0n), rational(1n)];
    let [h0, h1, k0, k1] = [0n, 1n, 1n, 0n];
    while (d !== 0n) {
        const part = n / d;
        const [h, k] = [part * h1 + h0, part * k1 + k0];
        if (k > 999n) break;
        [h0, h1, k0, k1] = [h1, h, k1, k];
        [previous, current] = [current, { n: h, d: k }];
        [n, d] = [d, n % d];
    }
    if (current.d === 1n && previous.d === 1n) return null;
    return value.n < 0n ? negate(current) : current;
}

/** Weitere Darstellungen des Ergebnisses */
export function describe(result: Value): Detail[] {
    const { value, exact } = result;
    const details: Detail[] = [];
    const push = (label: string, content: Notation | null): void => {
        if (content !== null) details.push({ label, content });
    };
    const isFraction = exact !== null && isNumber(exact);
    const known = isFraction ? exact.value : Number.isFinite(value) ? fromNumber(value) : null;

    // Was schon als Ergebnis dasteht, braucht keine Wiederholung.
    const isShown = present(result).approximation !== null;
    if (exact !== null && !isShown && !(isFraction && exact.value.d === 1n)) {
        const isReadable = isFraction ? isShortFraction(exact.value) : costOf(exact) <= 40;
        push(isFraction ? 'Als Bruch' : 'Exakt', isReadable ? writeTerm(exact) : null);
    }
    if (isFraction) {
        push('Gemischte Zahl', mixedNumber(exact.value));
        const digits = String(absolute(exact.value.n));
        if (exact.value.d === 1n && digits.length > MAX_WHOLE_LENGTH) {
            push('Stellen', numeral(String(digits.length)));
            // Als Text gesetzt darf die lange Ziffernfolge umbrechen.
            push('Alle Ziffern', text(`${exact.value.n < 0n ? '−' : ''}${digits}`));
        }
        const { period } = expand(exact.value, 10);
        push('Periode', period === '' ? null : numeral(period));
        push('Primfaktoren', exact.value.d === 1n ? primeFactors(exact.value.n) : null);
    }
    if (known === null) return details;
    const digits = isFraction ? 40 : 15;
    if (!isExactWith(known, DIGITS)) {
        push(`${digits} Ziffern`, text(displayRational(known, digits)));
    }
    push('Technisch', engineering(known));
    push('Grad/Min./Sek.', sexagesimal(known));
    const nearby = isFraction ? null : nearbyFraction(known);
    push('Näherungsbruch', nearby === null ? null : writeTermOf(nearby));
    if (known.n !== 0n && absolute(known.n) !== known.d) {
        const inverse = rational(known.d, known.n);
        push('Kehrwert', numeral(displayRational(inverse, DIGITS)));
    }
    return details;
}
