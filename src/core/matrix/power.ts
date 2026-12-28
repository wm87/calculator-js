import { CalculatorError } from '../errors.ts';
import {
    bitsOf,
    boundOf,
    DECLARED_ZERO,
    entryToNumber,
    isRational,
    isZero,
    MEASURED,
    RATIONALS,
    ROUNDED,
    toRounded,
    type Entry,
    type Rounded,
} from './field.ts';
import { rational, squareRoot, ZERO } from '../exact/rational.ts';

/** Größter Betrag eines Exponenten, mit dem Brüche genau potenziert werden */
export const MAX_EXPONENT = 100;
/** Rund 3000 Ziffern; längere Brüche liest niemand, und jede weitere Rechnung würde träge. */
export const MAX_ENTRY_BITS = 10_000;

const undefinedPower = (): CalculatorError => new CalculatorError('domain', 'Nicht definiert');

export function reciprocal(value: Entry): Entry {
    if (isZero(value)) {
        throw new CalculatorError(
            'domain',
            isRational(value) ? 'Division durch null' : 'Der Nenner ist im Rahmen der Rundung null',
        );
    }
    return isRational(value)
        ? RATIONALS.divide(RATIONALS.one, value)
        : ROUNDED.divide(ROUNDED.one, value);
}

/** Relativer Fehler von `**` und der Ränder, großzügig gerechnet */
const POWER_ERROR = 4 * Number.EPSILON;

/** Ränder eines Bereichs, nach außen gerundet; genau bekannte Zahlen bleiben es. */
const endsOf = ({ value, error }: Rounded): readonly number[] =>
    error === 0
        ? [value]
        : [-1, 1].map((side) => value + side * (error + Number.EPSILON * Math.abs(value)));

/**
 * Schranken von bᵉ aus den Werten an den Rändern: Bei fester Basis ist die Potenz monoton im
 * Exponenten und umgekehrt, die äußersten Werte liegen also dort.
 */
function roundedPower(base: Rounded, exponent: Rounded): Rounded {
    const isWhole = exponent.error === 0 && Number.isInteger(exponent.value);
    if (base.value < 0 && !isWhole) throw undefinedPower();
    const magnitude = { value: Math.abs(base.value), error: base.error };
    const bases = endsOf(magnitude).map((end) => Math.max(end, Number.MIN_VALUE));
    const values = bases.flatMap((b) => endsOf(exponent).map((e) => b ** e));
    const [low, high] = [Math.min(...values), Math.max(...values)];
    if (!Number.isFinite(high)) throw new CalculatorError('overflow', 'Ergebnis zu groß');
    const middle = low + (high - low) / 2;
    const error = ((high - low) / 2 + POWER_ERROR * high) * MEASURED + Number.MIN_VALUE;
    const isNegative = base.value < 0 && exponent.value % 2 !== 0;
    return { value: isNegative ? -middle : middle, error };
}

/** Potenz einer Zahl, die null sein kann. Bekannt ist nur, wie groß ihr Betrag höchstens ist. */
function powerOfZero(base: Rounded, exponent: Rounded): Rounded {
    const powerOf = (bound: number): number =>
        Math.max(...endsOf(exponent).map((e) => bound ** e)) * (1 + POWER_ERROR);
    const most = powerOf(boundOf(base) * MEASURED) + Number.MIN_VALUE;
    if (!Number.isFinite(most)) throw new CalculatorError('overflow', 'Ergebnis zu groß');
    // Nur ungerade Potenzen können negativ sein.
    const isOdd = exponent.error === 0 && exponent.value % 2 === 1;
    const size = base.size === undefined ? DECLARED_ZERO * most : powerOf(base.size);
    return isOdd ? { value: 0, error: most, size } : { value: most / 2, error: most / 2, size };
}

export function powerOfEntry(base: Entry, exponent: Entry): Entry {
    if (isZero(base) && !isZero(exponent)) {
        if (entryToNumber(exponent) < 0) return reciprocal(base);
        return isRational(base) ? ZERO : powerOfZero(base, toRounded(exponent));
    }
    if (isRational(base) && isRational(exponent) && exponent.d === 1n) {
        const magnitude = exponent.n < 0n ? -exponent.n : exponent.n;
        if (magnitude <= MAX_EXPONENT && bitsOf(base) * Number(magnitude) <= MAX_ENTRY_BITS) {
            const result = rational(base.n ** magnitude, base.d ** magnitude);
            return exponent.n < 0n ? reciprocal(result) : result;
        }
    }
    return roundedPower(toRounded(base), toRounded(exponent));
}

/** Wurzel einer Zahl, die im Rahmen ihrer Rundung auch null sein darf */
export function rootOfEntry(value: Entry): Entry {
    const exact = isRational(value) ? squareRoot(value) : null;
    return exact ?? powerOfEntry(value, rational(1n, 2n));
}
