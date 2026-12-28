import { CalculatorError } from '../errors.ts';
import { formatRational, toSuperscript } from '../exact/decimal.ts';
import type { Rational } from '../exact/rational.ts';
import type { Geometry, PrefixedUnit } from './catalog.ts';
import { combine, DIMENSIONLESS, type Dimension } from './dimension.ts';
import { multiplyFactors, powerOf, UNITY, type Factor } from './factor.ts';
import { syntaxError } from './reader.ts';

/**
 * Ein Faktor einer zusammengesetzten Einheit, zum Beispiel `s⁻²` oder `(100 m²)⁻¹`: Der Zähler steht
 * mit der inneren Potenz in der Klammer, denn 100 m² sind hundert Quadratmeter und nicht (100 m)².
 */
export interface UnitPart {
    readonly symbol: string;
    readonly source: PrefixedUnit | null;
    readonly count: Rational;
    readonly power: number;
    readonly exponent: number;
}

/** Exponenten der Größen, die im SI keine Dimension haben */
export type UnitGeometry = Readonly<Record<Geometry, number>>;

export interface Unit {
    /** Eindeutige, wieder lesbare Schreibweise: J/kg·K wird zu J·K/kg. */
    readonly text: string;
    readonly factor: Factor;
    readonly dimension: Dimension;
    /** Nur bei einzelnen Temperatureinheiten; in Zusammensetzungen zählt die Differenz. */
    readonly offset: Rational | null;
    /** Einzelne Temperaturdifferenz Δ°C oder Δ°F */
    readonly isDifference: boolean;
    readonly geometry: UnitGeometry;
    /** Größen, die nur die Dimension mit anderen teilen, etwa „Energiedosis“; meist leer */
    readonly quantities: readonly string[];
    /** Exponent der gemessenen Masseneinheit u; alle anderen Einheiten sind festgelegt. */
    readonly measured: number;
    readonly parts: readonly UnitPart[];
}

export const isSameGeometry = (a: UnitGeometry, b: UnitGeometry): boolean =>
    a.angle === b.angle && a.cycle === b.cycle && a.solid === b.solid && a.turn === b.turn;

/** Gleiche Dimension, andere Größe: Gy und Sv oder Bq und Hz. J/kg passt dagegen zu beiden. */
export function areDifferentQuantities(a: Unit, b: Unit): boolean {
    const [first, second] = [a, b].map(({ quantities }) => quantities.join());
    return first !== '' && second !== '' && first !== second;
}

export const MAX_EXPONENT = 12;
/** Hexadezimalstellen von Zähler und Nenner; mehr entsteht nur aus absichtlich riesigen Zählern. */
const MAX_FACTOR_LENGTH = 4000;

export function checkExponent(exponent: number): number {
    if (Math.abs(exponent) > MAX_EXPONENT) throw syntaxError('Exponent der Einheit zu groß');
    return exponent;
}

function checkSize(factor: Factor): Factor {
    const { n, d } = factor.ratio;
    if (n.toString(16).length + d.toString(16).length > MAX_FACTOR_LENGTH) {
        throw syntaxError('Einheit zu groß');
    }
    return factor;
}

const isOne = ({ n, d }: Rational): boolean => n === 1n && d === 1n;

/** Fasst gleiche Zeichen zusammen, damit m·m zu m² und m/m zu 1 wird. */
function collect(parts: readonly UnitPart[]): UnitPart[] {
    const merged: UnitPart[] = [];
    for (const part of parts) {
        if (part.source === null && isOne(part.count)) continue;
        const index = merged.findIndex(
            ({ symbol, count, power }) =>
                symbol === part.symbol &&
                power === part.power &&
                count.n === part.count.n &&
                count.d === part.count.d,
        );
        const existing = merged[index];
        if (existing === undefined) merged.push(part);
        else merged[index] = { ...existing, exponent: existing.exponent + part.exponent };
    }
    // Geprüft wird das Ergebnis: Auch verschachtelte Potenzen dürfen keine Riesenzahlen erzeugen.
    for (const { power, exponent } of merged) checkExponent(power * exponent);
    return merged.filter(({ exponent }) => exponent !== 0);
}

const raise = (text: string, exponent: number): string =>
    exponent === 1 ? text : `${text}${toSuperscript(exponent)}`;

/** Zähler sind endliche Dezimalzahlen; so viele Ziffern genügen immer für alle Stellen. */
function writeCount(count: Rational): string {
    return formatRational(count, String(count.n).length + 4 * String(count.d).length);
}

/** Zähler stehen immer in Klammern: „12 3/4 l“ läse jeder als 12,75 Liter. */
function writePart({ symbol, source, count, power }: UnitPart, size: number): string {
    if (isOne(count)) return raise(symbol, size);
    const name = source === null ? '' : ` ${raise(symbol, power)}`;
    return raise(`(${writeCount(count)}${name})`, size);
}

function writeParts(parts: readonly UnitPart[]): string {
    const write = (selected: readonly UnitPart[]): string =>
        selected.map((part) => writePart(part, Math.abs(part.exponent))).join('·');
    const top = write(parts.filter(({ exponent }) => exponent > 0)) || '1';
    const below = parts.filter(({ exponent }) => exponent < 0);
    const [first] = below;
    if (first === undefined) return top;
    const isSimple = below.length === 1 && (first.exponent === -1 || isOne(first.count));
    return `${top}/${isSimple ? write(below) : `(${write(below)})`}`;
}

/** Vor einer Temperatur mit eigenem Nullpunkt ergibt ein Zähler keinen Sinn: 2 °C sind keine Einheit. */
function readOffset(single: UnitPart | undefined): Rational | null {
    const offset = single?.source?.unit.offset ?? null;
    if (single === undefined || offset === null || isOne(single.count)) return offset;
    throw new CalculatorError('domain', `Vor ${single.symbol} ist als Einheit kein Zähler möglich`);
}

export function createUnit(source: readonly UnitPart[]): Unit {
    const parts = collect(source);
    const [first] = parts;
    const isSingle = parts.length === 1 && first?.exponent === 1 && first.power === 1;
    const single = isSingle ? first : undefined;
    const geometry = { angle: 0, cycle: 0, solid: 0, turn: 0 };
    let factor = UNITY;
    let dimension = DIMENSIONLESS;
    let measured = 0;
    const quantities = new Set<string>();
    for (const { source: named, count, power, exponent } of parts) {
        factor = checkSize(multiplyFactors(factor, powerOf({ ratio: count, pi: 0 }, exponent)));
        if (named === null) continue;
        const total = power * exponent;
        const size = multiplyFactors(named.prefix.factor, named.unit.factor);
        factor = checkSize(multiplyFactors(factor, powerOf(size, total)));
        dimension = combine(dimension, named.unit.dimension, total);
        if (named.unit.geometry !== null) geometry[named.unit.geometry] += total;
        if (named.unit.isMeasured) measured += total;
        if (named.unit.quantity !== null) quantities.add(named.unit.quantity);
    }
    return {
        text: writeParts(parts),
        factor,
        dimension,
        offset: readOffset(single),
        isDifference: single?.source?.unit.isDifference === true,
        geometry,
        quantities: [...quantities].sort(),
        measured,
        parts,
    };
}

/**
 * Setzt Zahl und Einheit so zusammen, dass `parseRequest` beides wieder trennt: `5 km/h`, aber
 * `12 · (0.75 l)`. Reine Zahlen haben keine Einheit.
 */
export function attachUnit(amount: string, { text }: Pick<Unit, 'text'>): string {
    if (text === '1') return amount;
    return `${amount} ${text.startsWith('(') ? '· ' : ''}${text}`;
}
