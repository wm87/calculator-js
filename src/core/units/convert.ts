import { CalculatorError, shorten } from '../errors.ts';
import { displayRational, isExactWith } from '../exact/decimal.ts';
import { absolute, add, divide, negate, rational, ZERO, type Rational } from '../exact/rational.ts';
import { findSimilar } from './catalog.ts';
import { findCategory, nameOfUnit } from './categories.ts';
import {
    DIMENSIONLESS,
    isPureTime,
    isReciprocal,
    isSameDimension,
    LIGHT,
    TIME,
    writeBaseUnits,
    writeDimension,
} from './dimension.ts';
import {
    divideFactors,
    evaluateFactor,
    multiplyFactors,
    powerOf,
    UNITY,
    writeExact,
    type Factor,
} from './factor.ts';
import { parseUnit } from './parse.ts';
import { areDifferentQuantities, attachUnit, type Unit, type UnitGeometry } from './unit.ts';

export interface Conversion {
    readonly value: Factor;
    readonly from: Unit;
    readonly to: Unit;
    /** Exaktes Ergebnis, bei Winkeln mit π als Symbol */
    readonly exact: Factor;
    /** Dasselbe als Bruch zum Weiterrechnen */
    readonly result: Rational;
    /** Aus dem Verbrauch wird die Reichweite: Es zählt der Kehrwert. */
    readonly isReciprocal: boolean;
    /** Potenz von 2π zwischen Umdrehungen und Radiant, sonst 1 */
    readonly turns: Factor;
    /** Das Ergebnis hängt von einem Messwert ab und ist nur auf dessen Stellen genau. */
    readonly isMeasured: boolean;
    /** Schon die Angabe ist nur gerundet bekannt. */
    readonly isRounded: boolean;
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
/** Umdrehung in Radiant */
const TURN: Factor = { ratio: { n: 2n, d: 1n }, pi: 1 };

/** Schreibweise einer Einheit in einer Meldung */
const quote = ({ text }: Unit): string => shorten(text);

function describe(unit: Unit): string {
    const symbol = writeDimension(unit.dimension);
    const name = nameOfUnit(unit);
    return `${quote(unit)} (${name === null ? '' : `${name}, `}${symbol === '1' ? 'ohne Dimension' : symbol})`;
}

/** Unterschied beider Seiten in Winkeln, Schwingungen, Umdrehungen und Raumwinkeln */
function compareGeometry(from: Unit, to: Unit): UnitGeometry {
    const sign = isReciprocal(from.dimension, to.dimension) ? -1 : 1;
    const [a, b] = [from.geometry, to.geometry];
    return {
        angle: a.angle * sign - b.angle,
        cycle: a.cycle * sign - b.cycle,
        solid: a.solid * sign - b.solid,
        turn: a.turn * sign - b.turn,
    };
}

/**
 * Enthalten beide Seiten gleich viele Winkel? 1 sr ist 1 rad² und zählt doppelt. Hz darf fehlen oder
 * eine Umdrehung meinen.
 */
function hasSameAngles(from: Unit, to: Unit): boolean {
    const { angle, cycle, solid, turn } = compareGeometry(from, to);
    const angles = angle + turn + 2 * solid;
    return angles === 0 || angles + cycle === 0;
}

const isPlain = ({ geometry }: Unit): boolean =>
    Object.values(geometry).every((exponent) => exponent === 0);

/** Zählt eine Einheit wie rad/s oder s/rad einen Winkel je Zeit? */
const isSpin = ({ geometry, dimension }: Unit): boolean =>
    geometry.angle * (dimension[TIME] ?? 0) === -1;

/** Grund, aus dem sich reine Zeitpotenzen wegen ihrer Winkel nicht umrechnen lassen, sonst `null` */
function findAngleConflict(from: Unit, to: Unit): string | null {
    if (from.geometry.angle === 0 && to.geometry.angle === 0) return null;
    const [plain, other] = from.geometry.angle === 0 ? [from, to] : [to, from];
    return isPlain(plain) && isSpin(other)
        ? `Mehrdeutig: ${quote(plain)} sagt nicht, ob Umdrehungen oder Radiant gezählt werden. Eindeutig sind Hz, rpm, U/min und rad/s.`
        : countDifferently(from, to);
}

const countDifferently = (from: Unit, to: Unit): string =>
    `${quote(from)} und ${quote(to)} zählen Winkel verschieden oft und lassen sich nicht ineinander umrechnen`;

/**
 * Grund, aus dem gleiche Dimensionen wegen ihrer Winkel nicht zusammenpassen, sonst `null`. Mit
 * rad = 1 bleibt v = ω·r gültig; ein Raumwinkel fällt dagegen nie einfach weg.
 */
function findGeometryConflict(from: Unit, to: Unit): string | null {
    if (hasSameAngles(from, to)) return null;
    if (isSameDimension(from.dimension, DIMENSIONLESS)) {
        // Zahlen und Prozent sagen nicht, was sie zählen, und passen deshalb zu jedem Winkel.
        return isPlain(from) || isPlain(to) ? null : countDifferently(from, to);
    }
    const isLight = from.dimension[LIGHT] !== 0;
    if (isLight || compareGeometry(from, to).solid !== 0) {
        const hint = isLight ? ': 1 lm = 1 cd·sr' : '';
        return `Zwischen ${quote(from)} und ${quote(to)} fehlt der Raumwinkel${hint}`;
    }
    return isPureTime(from.dimension) ? findAngleConflict(from, to) : null;
}

/** Zeichen, die anderswo etwas anderes heißen, und was dann gemeint ist */
const LOOKALIKES: Readonly<Record<string, string>> = {
    C: '°C',
    F: '°F',
    g: 'gₙ',
    kt: 'kn',
    qm: 'm²',
};

/** Vorschlag, wenn eine ähnlich geschriebene Einheit zur Gegenseite passt: Zu km/h gehört kn statt kt. */
function suggestInstead(unit: Unit, other: Unit): string | null {
    const lookalike = LOOKALIKES[unit.text];
    const candidates = [...(lookalike === undefined ? [] : [lookalike]), ...findSimilar(unit.text)];
    const isIntended = (candidate: Unit): boolean =>
        isSameDimension(candidate.dimension, other.dimension) &&
        findCategory(candidate) !== undefined;
    const intended = candidates.map(parseUnit).find(isIntended);
    return intended === undefined ? null : `Meintest du ${intended.text} statt ${unit.text}?`;
}

/** Grund, aus dem sich zwei Einheiten nicht ineinander umrechnen lassen, sonst `null` */
function findConflict(from: Unit, to: Unit): string | null {
    const isInverse = isReciprocal(from.dimension, to.dimension);
    if (!isInverse && !isSameDimension(from.dimension, to.dimension)) {
        const reason = `${describe(from)} lässt sich nicht in ${describe(to)} umrechnen`;
        const hint = suggestInstead(from, to) ?? suggestInstead(to, from);
        return hint === null ? reason : `${reason}. ${hint}`;
    }
    for (const [temperature, difference] of [
        [from, to],
        [to, from],
    ] as const) {
        if (temperature.offset !== null && difference.isDifference) {
            return `${temperature.text} ist eine Temperatur, ${difference.text} eine Temperaturdifferenz. Ineinander umrechnen lassen sie sich nicht.`;
        }
    }
    return findGeometryConflict(from, to);
}

export const canConvert = (from: Unit, to: Unit): boolean => findConflict(from, to) === null;

/** Eine Umdrehung sind 2π rad, aber das Verzeichnis zählt sie in Hz und rpm als 1. */
function turnsBetween(from: Unit, to: Unit): Factor {
    const { angle, cycle, solid, turn } = compareGeometry(from, to);
    // Steht dem Hertz ein Winkel gegenüber, meint es Umdrehungen: 50 Hz = 100π rad/s.
    if (angle + cycle + turn + 2 * solid === 0) return powerOf(TURN, cycle + turn);
    // 3000 rpm sind 3000 1/min. In Produkten wie Drehmoment mal Drehzahl zählt dagegen der Radiant.
    if (isPureTime(from.dimension) && angle + turn !== 0) return UNITY;
    return powerOf(TURN, turn);
}

/** Verschiebt den Nullpunkt. Mit π ist die Summe nur auf 50 Stellen genau, nie „exakt“. */
function shift(factor: Factor, offset: Rational | null): Factor {
    return offset === null ? factor : { ratio: add(evaluateFactor(factor), offset), pi: 0 };
}

/** Bei Temperaturen zählt der Nullpunkt; unterhalb davon gibt es keine. */
function toBase(value: Factor, { factor, offset }: Unit): Factor {
    const shifted = shift(value, offset);
    if (offset !== null && shifted.ratio.n < 0n) {
        throw new CalculatorError('domain', ABSOLUTE_ZERO);
    }
    return multiplyFactors(shifted, factor);
}

/** Hängt der Faktor von einem Messwert ab? u → u und kg/u → g/u kürzen ihn heraus. */
function dependsOnMeasurement(from: Unit, to: Unit): boolean {
    const sign = isReciprocal(from.dimension, to.dimension) ? -1 : 1;
    return from.measured * sign !== to.measured;
}

/** Rechnet exakt um. Unvereinbare Größen werden mit ihren Dimensionen abgelehnt. */
export function convert(
    amount: Factor | Rational,
    from: Unit,
    to: Unit,
    isRounded = false,
): Conversion {
    const value = 'ratio' in amount ? amount : { ratio: amount, pi: 0 };
    const conflict = findConflict(from, to);
    if (conflict !== null) throw new CalculatorError('domain', conflict);
    // Kelvin und Rankine haben keinen Versatz, wohl aber denselben Nullpunkt wie Celsius.
    if (from.offset === null && to.offset !== null && value.ratio.n < 0n) {
        throw new CalculatorError('domain', ABSOLUTE_ZERO);
    }
    const base = toBase(value, from);
    const isInverse = isReciprocal(from.dimension, to.dimension);
    if (isInverse && base.ratio.n === 0n) {
        throw new CalculatorError('domain', 'Der Kehrwert von 0 ist nicht definiert');
    }
    const turns = turnsBetween(from, to);
    const inTarget = multiplyFactors(isInverse ? divideFactors(UNITY, base) : base, turns);
    const scaled = divideFactors(inTarget, to.factor);
    const exact = shift(scaled, to.offset === null ? null : negate(to.offset));
    return {
        value,
        from,
        to,
        exact,
        result: evaluateFactor(exact),
        isReciprocal: isInverse,
        turns,
        // Null mal ein Messwert ist genau null.
        isMeasured: base.ratio.n !== 0n && dependsOnMeasurement(from, to),
        isRounded,
    };
}

/** Lässt sich das Ergebnis mit so vielen Ziffern ohne Rundung und Messfehler schreiben? */
export function isExactResult(
    { exact, result, isMeasured, isRounded }: Conversion,
    digits: number,
): boolean {
    return !isMeasured && !isRounded && exact.pi === 0 && isExactWith(result, digits);
}

/** Größter Exponent k mit 10^k ≤ |value| */
function orderOf({ n, d }: Rational): number {
    const size = absolute(n);
    const order = String(size).length - String(d).length;
    const isBelow = order >= 0 ? size < d * 10n ** BigInt(order) : size * 10n ** BigInt(-order) < d;
    return isBelow ? order - 1 : order;
}

/**
 * Geltende Ziffern nach einer Verschiebung des Nullpunkts. Dabei bleibt die Unsicherheit erhalten und
 * nicht die Ziffernzahl: 20 °C auf 1 K genau sind 293 K und nicht 290 K. `lastPlace` ist der
 * Zehnerexponent der letzten Stelle der Eingabe. Unter 1 liegt die Zahl, wenn das Ergebnis kleiner
 * als diese Stelle ist: 273 K sind −0,15 °C und auf 1 K genau 0 °C.
 */
export function digitsAfterShift(conversion: Conversion, lastPlace: number): number {
    const { value, from, to, result, isReciprocal: isInverse } = conversion;
    if (result.n === 0n) return 1;
    const slope = isInverse
        ? divide(add(result, to.offset ?? ZERO), evaluateFactor(shift(value, from.offset)))
        : divide(evaluateFactor(from.factor), evaluateFactor(to.factor));
    return orderOf(result) - orderOf(slope) - lastPlace + 1;
}

/** Schreibt das Ergebnis mit so vielen geltenden Ziffern, wie `digitsAfterShift` sie zählt. */
export function writeResult(
    { result }: Conversion,
    digits: number,
    writeNumber: (value: Rational, digits: number) => string,
): string {
    if (digits >= 1) return writeNumber(result, digits);
    // Übrig bleibt von der letzten Stelle nur eine Einheit oder nichts.
    const place = powerOf({ ratio: rational(10n), pi: 0 }, orderOf(result) + 1 - digits).ratio;
    const isHalf = 2n * absolute(result.n) * place.d >= place.n * result.d;
    const size = isHalf ? place : ZERO;
    return writeNumber(result.n < 0n ? negate(size) : size, 1);
}

const show = (value: Rational): string => displayRational(value, DISPLAY_DIGITS);

/** Zahl in einer Gleichung; gerundet, wenn sie sich nicht in lesbarer Länge exakt schreiben lässt */
interface Operand {
    readonly text: string;
    readonly isRounded: boolean;
}

function write(factor: Factor): Operand {
    const exact = writeExact(factor);
    return { text: exact ?? show(evaluateFactor(factor)), isRounded: exact === null };
}

/** Die umzurechnende Zahl; mit ≈ eingegeben ist sie auch ausgeschrieben gerundet. */
function writeAmount({ value, isRounded }: Conversion): Operand {
    const written = write(value);
    return { ...written, isRounded: written.isRounded || isRounded };
}

/** Der Divisor braucht Klammern: 293.15 : 5/9 läse sich von links als 293.15 : 5 : 9. */
const bracket = (text: string): string => (/[/·−]/.test(text) ? `(${text})` : text);

type Label = Pick<Unit, 'text'>;

/** `isRounded` gilt für die linke Seite; dann ist auch die Gleichung nur ungefähr richtig. */
function equation(left: string, factor: Factor, unit: Label, isRounded = false): string {
    const exact = isRounded ? null : writeExact(factor);
    const value = evaluateFactor(factor);
    const isPlain = factor.pi === 0 && isExactWith(value, 25);
    const approximation = exact === null || !isPlain ? ` ≈ ${attachUnit(show(value), unit)}` : '';
    return `${left}${exact === null ? '' : ` = ${attachUnit(exact, unit)}`}${approximation}`;
}

function describeAccuracy(conversion: Conversion, digits: number): ConversionFact {
    const { exact, to, isMeasured, isRounded } = conversion;
    const tone = 'neutral';
    if (isRounded) {
        return { label: 'Genauigkeit', text: 'gerundet, wie schon die Eingabe', tone };
    }
    if (isMeasured) {
        return { label: 'Genauigkeit', text: 'Messwert, etwa 10 geltende Ziffern', tone };
    }
    if (isExactResult(conversion, digits)) return { label: 'Genauigkeit', text: 'exakt', tone };
    const written = writeExact(exact);
    if (written !== null) return { label: 'Exakt', text: attachUnit(written, to), tone };
    const place = digits > 1 ? `${digits} Ziffern` : 'die letzte Stelle der Eingabe';
    return { label: 'Genauigkeit', text: `gerundet auf ${place}`, tone };
}

export function conversionFacts(conversion: Conversion, digits: number): ConversionFact[] {
    const { from, to, turns, isReciprocal: isInverse } = conversion;
    // Der Faktor bleibt auch bei 0 u ein Messwert.
    const isMeasured = dependsOnMeasurement(from, to);
    const facts = [describeAccuracy(conversion, digits)];
    if (from.offset === null && to.offset === null && !isInverse) {
        const factor = multiplyFactors(divideFactors(from.factor, to.factor), turns);
        const text = equation(attachUnit('1', from), factor, to, isMeasured);
        facts.push({ label: 'Faktor', text, tone: 'neutral' });
    }
    facts.push({ label: 'Größe', text: describeQuantity(from, to), tone: 'neutral' });
    if (isInverse) {
        facts.push({
            label: 'Kehrwert',
            text: `${from.text} und ${to.text} sind Kehrwerte: Je größer das eine, desto kleiner das andere.`,
            tone: 'warning',
        });
    }
    if (isMeasured) {
        facts.push({
            label: 'Messwert',
            text: 'Die atomare Masseneinheit ist gemessen (CODATA 2022), nicht festgelegt.',
            tone: 'warning',
        });
    }
    if (areDifferentQuantities(from, to)) {
        const [a, b] = [from, to].map(({ quantities }) => quantities.join(' und '));
        facts.push({
            label: 'Andere Größe',
            text: `${from.text} (${a ?? ''}) und ${to.text} (${b ?? ''}) haben nur die Dimension gemeinsam.`,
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

function describeQuantity(from: Unit, to: Unit): string {
    const symbol = writeDimension(from.dimension);
    if (symbol === '1') return 'ohne Dimension';
    const name = nameOfUnit(from, to);
    return `${name === null ? '' : `${name}: `}${symbol}, in SI-Einheiten ${writeBaseUnits(from.dimension)}`;
}

/** Definitionen der benutzten Einheiten. Bei °C und °F ist es eine Formel, denn 1 °C ist nicht 1 K. */
function defineUnits({ from, to }: Conversion): string[] {
    const seen = new Set<string>();
    return [from, to].flatMap(({ parts, offset }) =>
        parts.flatMap(({ symbol, source }) => {
            if (source === null || seen.has(symbol)) return [];
            seen.add(symbol);
            const { prefix, unit } = source;
            const own = writeBaseUnits(unit.dimension);
            if (symbol === own) return [];
            const size = multiplyFactors(prefix.factor, unit.factor);
            if (unit.offset === null) {
                return [equation(`1 ${symbol}`, size, { text: own }, unit.isMeasured)];
            }
            if (offset === null) return [equation(`Δ 1 ${symbol}`, size, { text: own })];
            const shifted = `T in ${symbol} + ${show(unit.offset)}`;
            const isKelvin = size.ratio.n === size.ratio.d;
            return [`T in ${own} = ${isKelvin ? shifted : `(${shifted}) · ${write(size).text}`}`];
        }),
    );
}

/** Weg des Wertes zur SI-Einheit */
function stepToBase(conversion: Conversion, inBase: Factor): ConversionStep {
    const { value, from } = conversion;
    const unit = { text: writeBaseUnits(from.dimension) };
    const { text, isRounded } = writeAmount(conversion);
    const size = write(from.factor);
    if (from.offset !== null) {
        const sum = `(${text} + ${show(from.offset)}) · ${size.text}`;
        return {
            rule: 'Nullpunkt verschieben und in Kelvin umrechnen',
            lines: [equation(sum, inBase, unit, isRounded || value.pi !== 0)],
        };
    }
    const isMeasured = from.measured !== 0;
    return {
        rule: 'In SI-Einheiten umrechnen',
        lines: [
            equation(attachUnit('1', from), from.factor, unit, isMeasured),
            equation(
                `${text} · ${size.text}`,
                inBase,
                unit,
                // 0 bleibt 0, wie ungenau der Faktor auch ist.
                isRounded || (value.ratio.n !== 0n && (size.isRounded || isMeasured)),
            ),
        ],
    };
}

/** Definitionen der benutzten Einheiten, Weg zur SI-Einheit und zurück */
export function conversionSteps(conversion: Conversion): ConversionStep[] {
    const { value, from, to, exact, turns, isMeasured, isReciprocal: isInverse } = conversion;
    if (from.text === to.text) {
        const { text, isRounded } = writeAmount(conversion);
        const start = attachUnit(text, from);
        return [{ rule: 'Gleiche Einheit', lines: [`${isRounded ? '≈ ' : ''}${start} bleibt.`] }];
    }
    const definitions = defineUnits(conversion);
    const steps: ConversionStep[] =
        definitions.length === 0 ? [] : [{ rule: 'Einheiten nachschlagen', lines: definitions }];
    let current = toBase(value, from);
    steps.push(stepToBase(conversion, current));

    const base = { text: writeBaseUnits(to.dimension) };
    const isUncertain = from.measured !== 0 || conversion.isRounded;
    if (isInverse) {
        const { text, isRounded } = write(current);
        current = divideFactors(UNITY, current);
        steps.push({
            rule: 'Kehrwert bilden',
            lines: [equation(`1 : ${bracket(text)}`, current, base, isRounded || isUncertain)],
        });
    }
    if (turns.pi !== 0) {
        const { text, isRounded } = write(current);
        const factor =
            turns.pi > 0
                ? `· ${write(turns).text}`
                : `: ${bracket(write(divideFactors(UNITY, turns)).text)}`;
        current = multiplyFactors(current, turns);
        steps.push({
            rule: 'Zwischen Umdrehungen und Radiant wechseln',
            lines: [
                '1 Umdrehung = 2·π rad',
                equation(`${text} ${factor}`, current, base, isRounded || isUncertain),
            ],
        });
    }
    const dividend = write(current);
    const divisor = write(to.factor);
    const quotient = `${dividend.text} : ${bracket(divisor.text)}`;
    const isRounded =
        conversion.isRounded ||
        (current.ratio.n !== 0n && (dividend.isRounded || divisor.isRounded || isMeasured));
    steps.push({
        rule:
            to.offset === null
                ? 'In die Zieleinheit umrechnen'
                : 'In die Zieleinheit umrechnen und Nullpunkt zurückschieben',
        lines: [
            equation(
                to.offset === null ? quotient : `${quotient} − ${show(to.offset)}`,
                exact,
                to,
                isRounded || (to.offset !== null && current.pi !== 0),
            ),
        ],
    });
    return steps;
}
