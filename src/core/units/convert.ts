import { CalculatorError } from '../errors.ts';
import { displayRational, isExactWith } from '../exact/decimal.ts';
import { add, negate, ONE, type Rational } from '../exact/rational.ts';
import { nameOfDimension } from './categories.ts';
import {
    isReciprocal,
    isSameDimension,
    writeBaseUnits,
    writeDimension,
    type Dimension,
} from './dimension.ts';
import {
    divideFactors,
    evaluateFactor,
    multiplyFactors,
    writeExact,
    type Factor,
} from './factor.ts';
import type { Unit } from './parse.ts';

export interface Conversion {
    readonly value: Rational;
    readonly from: Unit;
    readonly to: Unit;
    /** Exaktes Ergebnis, bei Winkeln mit π als Symbol */
    readonly exact: Factor;
    /** Dasselbe als Bruch zum Weiterrechnen */
    readonly result: Rational;
    /** Aus dem Verbrauch wird die Reichweite: Es zählt der Kehrwert. */
    readonly isReciprocal: boolean;
}

export interface ConversionFact {
    readonly label: string;
    readonly text: string;
    readonly tone: 'neutral' | 'warning';
}

export interface ConversionStep {
    readonly rule: string;
    readonly lines: readonly string[];
}

const ABSOLUTE_ZERO = 'Temperatur unterhalb des absoluten Nullpunkts';
const DISPLAY_DIGITS = 12;

function describe(unit: Unit): string {
    const name = nameOfDimension(unit.dimension);
    const symbol = writeDimension(unit.dimension);
    return `${unit.text} (${name === null ? '' : `${name}, `}${symbol === '1' ? 'ohne Dimension' : symbol})`;
}

/** Bei Temperaturen zählt der Nullpunkt; unterhalb davon gibt es keine. */
function toBase(value: Rational, { factor, offset }: Unit): Factor {
    const shifted = offset === null ? value : add(value, offset);
    if (offset !== null && shifted.n < 0n) throw new CalculatorError('domain', ABSOLUTE_ZERO);
    return multiplyFactors({ ratio: shifted, pi: 0 }, factor);
}

function isAbsoluteTemperature({ parts, dimension }: Unit): boolean {
    const [part] = parts;
    const symbol = part?.source?.unit.symbol;
    return parts.length === 1 && dimension[4] === 1 && (symbol === 'K' || symbol === '°R');
}

/** Rechnet exakt um. Unvereinbare Größen werden mit ihren Dimensionen abgelehnt. */
export function convert(value: Rational, from: Unit, to: Unit): Conversion {
    const isSame = isSameDimension(from.dimension, to.dimension);
    const isInverse = isReciprocal(from.dimension, to.dimension);
    if (!isSame && !isInverse) {
        throw new CalculatorError(
            'domain',
            `${describe(from)} lässt sich nicht in ${describe(to)} umrechnen`,
        );
    }
    // Kelvin und Rankine haben keinen Versatz, wohl aber denselben Nullpunkt wie Celsius.
    const isAbsolute = to.offset !== null && isAbsoluteTemperature(from);
    if ((isAbsolute || (from.offset === null && to.offset !== null)) && value.n < 0n) {
        throw new CalculatorError('domain', ABSOLUTE_ZERO);
    }
    const base = toBase(value, from);
    if (isInverse) {
        if (base.ratio.n === 0n) {
            throw new CalculatorError('domain', 'Der Kehrwert von 0 ist nicht definiert');
        }
        const exact = divideFactors({ ratio: ONE, pi: 0 }, multiplyFactors(base, to.factor));
        return { value, from, to, exact, result: evaluateFactor(exact), isReciprocal: true };
    }
    const scaled = divideFactors(base, to.factor);
    const exact =
        to.offset === null ? scaled : { ratio: add(scaled.ratio, negate(to.offset)), pi: 0 };
    return { value, from, to, exact, result: evaluateFactor(exact), isReciprocal: false };
}

const show = (value: Rational): string => displayRational(value, DISPLAY_DIGITS);

/** Exakt, wenn möglich, sonst gerundet mit ≈ */
function showFactor(factor: Factor): string {
    return writeExact(factor) ?? `≈ ${show(evaluateFactor(factor))}`;
}

function equation(left: string, factor: Factor, unit: string): string {
    const exact = writeExact(factor);
    const suffix = unit === '1' ? '' : ` ${unit}`;
    const value = evaluateFactor(factor);
    const isPlain = factor.pi === 0 && isExactWith(value, 25);
    const approximation = exact === null || !isPlain ? ` ≈ ${show(value)}${suffix}` : '';
    return exact === null
        ? `${left}${approximation}`
        : `${left} = ${exact}${suffix}${approximation}`;
}

export function conversionFacts(conversion: Conversion, digits: number): ConversionFact[] {
    const { exact, result, from, to, isReciprocal: isInverse } = conversion;
    const facts: ConversionFact[] = [];
    const written = writeExact(exact);
    const isShown = exact.pi === 0 && isExactWith(result, digits);
    if (isShown) facts.push({ label: 'Genauigkeit', text: 'exakt', tone: 'neutral' });
    else {
        facts.push({
            label: written === null ? 'Genauigkeit' : 'Exakt',
            text: written === null ? `gerundet auf ${digits} Ziffern` : `${written} ${to.text}`,
            tone: 'neutral',
        });
    }
    if (from.offset === null && to.offset === null && !isInverse) {
        facts.push({
            label: 'Faktor',
            text: equation(`1 ${from.text}`, divideFactors(from.factor, to.factor), to.text),
            tone: 'neutral',
        });
    }
    facts.push({ label: 'Größe', text: describeDimension(from.dimension), tone: 'neutral' });
    if (isInverse) {
        facts.push({
            label: 'Kehrwert',
            text: `${from.text} und ${to.text} sind Kehrwerte: Je größer das eine, desto kleiner das andere.`,
            tone: 'warning',
        });
    }
    if (from.isMeasured || to.isMeasured) {
        facts.push({
            label: 'Messwert',
            text: 'Die atomare Masseneinheit ist gemessen (CODATA 2022), nicht festgelegt.',
            tone: 'warning',
        });
    }
    if (hasDifference(from) || hasDifference(to)) {
        facts.push({
            label: 'Temperatur',
            text: 'In zusammengesetzten Einheiten zählt die Temperaturdifferenz.',
            tone: 'warning',
        });
    }
    return facts;
}

/** °C oder °F als Teil einer zusammengesetzten Einheit */
function hasDifference({ parts, offset }: Unit): boolean {
    return offset === null && parts.some(({ source }) => (source?.unit.offset ?? null) !== null);
}

function describeDimension(dimension: Dimension): string {
    const symbol = writeDimension(dimension);
    if (symbol === '1') return 'ohne Dimension';
    const name = nameOfDimension(dimension);
    return `${name === null ? '' : `${name}: `}${symbol}, in SI-Einheiten ${writeBaseUnits(dimension)}`;
}

/** Definitionen der benutzten Einheiten, Weg zur SI-Einheit und zurück */
export function conversionSteps(conversion: Conversion): ConversionStep[] {
    const { value, from, to, exact, isReciprocal: isInverse } = conversion;
    const base = writeBaseUnits(from.dimension);
    const steps: ConversionStep[] = [];

    const seen = new Set<string>();
    const definitions = [...from.parts, ...to.parts].flatMap(({ symbol, source }) => {
        if (source === null || seen.has(symbol)) return [];
        seen.add(symbol);
        const { prefix, unit } = source;
        const own = writeBaseUnits(unit.dimension);
        if (symbol === own) return [];
        const size = multiplyFactors(prefix.factor, unit.factor);
        return [equation(`1 ${symbol}`, size, own)];
    });
    if (definitions.length > 0) steps.push({ rule: 'Einheiten nachschlagen', lines: definitions });

    const start = `${show(value)} ${from.text}`;
    const inBase = toBase(value, from);
    if (from.offset === null) {
        steps.push({
            rule: 'In SI-Einheiten umrechnen',
            lines: [
                equation(`1 ${from.text}`, from.factor, base),
                equation(`${show(value)} · ${showFactor(from.factor)}`, inBase, base),
            ],
        });
    } else {
        const sum = `(${show(value)} + ${show(from.offset)}) · ${showFactor(from.factor)}`;
        steps.push({
            rule: 'Nullpunkt verschieben und in Kelvin umrechnen',
            lines: [equation(sum, inBase, base)],
        });
    }

    if (isInverse) {
        const inverse = divideFactors({ ratio: ONE, pi: 0 }, inBase);
        const inverseBase = writeBaseUnits(to.dimension);
        steps.push({
            rule: 'Kehrwert bilden',
            lines: [equation(`1 : ${showFactor(inBase)}`, inverse, inverseBase)],
        });
        steps.push({
            rule: 'In die Zieleinheit umrechnen',
            lines: [equation(`${showFactor(inverse)} : ${showFactor(to.factor)}`, exact, to.text)],
        });
        return steps;
    }
    const quotient = `${showFactor(inBase)} : ${showFactor(to.factor)}`;
    steps.push({
        rule:
            to.offset === null
                ? 'In die Zieleinheit umrechnen'
                : 'In die Zieleinheit umrechnen und Nullpunkt zurückschieben',
        lines: [
            equation(
                to.offset === null ? quotient : `${quotient} − ${show(to.offset)}`,
                exact,
                to.text,
            ),
        ],
    });
    if (from.text === to.text) return [{ rule: 'Gleiche Einheit', lines: [`${start} bleibt.`] }];
    return steps;
}
