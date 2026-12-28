import {
    absolute,
    bitLength,
    greatestCommonDivisor,
    integerRoot,
    rational,
    toNumber,
    type Rational,
} from './rational.ts';
import { areRootsOf, DOUBLE_BITS, isolateRoots, magnitudeOf, type IsolatedRoot } from './roots.ts';

/** Polynom mit ganzzahligen Koeffizienten, der konstante zuerst. */
export type Polynomial = readonly bigint[];

export interface Root {
    readonly re: Rational | number;
    readonly im: number;
    /** Exakte Darstellung mit Wurzel, falls die Nullstelle zu einem quadratischen Faktor gehört. */
    readonly radical?: string;
}

export interface PolynomialRoot extends Root {
    readonly multiplicity: number;
}

const MAX_SQUARE_FACTOR = 10_000n;

function leading(polynomial: Polynomial): bigint {
    return polynomial.at(-1) ?? 0n;
}

function degree(polynomial: Polynomial): number {
    return polynomial.length - 1;
}

/** Entfernt führende Nullen, kürzt den gemeinsamen Teiler und macht den Leitkoeffizienten positiv. */
export function primitive(polynomial: Polynomial): bigint[] {
    const trimmed = polynomial.slice(0, polynomial.findLastIndex((value) => value !== 0n) + 1);
    const content = trimmed.reduce(greatestCommonDivisor, 0n);
    const divisor = leading(trimmed) < 0n ? -content : content;
    return trimmed.map((value) => value / divisor);
}

function derivative(polynomial: Polynomial): bigint[] {
    return polynomial.slice(1).map((value, index) => value * BigInt(index + 1));
}

/** Pseudodivision: Der Dividend wird so erweitert, dass alle Koeffizienten ganz bleiben. */
function divide(
    dividend: Polynomial,
    divisor: Polynomial,
): { readonly quotient: bigint[]; readonly rest: bigint[] } {
    const lead = leading(divisor);
    const offset = degree(divisor);
    let rest = [...dividend];
    let quotient = Array.from({ length: Math.max(0, rest.length - offset) }, () => 0n);
    for (let shift = degree(dividend) - offset; shift >= 0; shift -= 1) {
        const factor = rest[shift + offset] ?? 0n;
        rest = rest.map((value, index) => value * lead - factor * (divisor[index - shift] ?? 0n));
        quotient = quotient.map((value, index) => (index === shift ? factor : value * lead));
    }
    return { quotient, rest: rest.slice(0, offset) };
}

function commonDivisor(a: Polynomial, b: Polynomial): bigint[] {
    let x = primitive(a);
    let y = primitive(b);
    while (y.length > 0) [x, y] = [y, primitive(divide(x, y).rest)];
    return x;
}

function quotientOf(dividend: Polynomial, divisor: Polynomial): bigint[] {
    return primitive(divide(dividend, divisor).quotient);
}

/** Zerlegt in Faktoren ohne mehrfache Nullstellen, geordnet nach deren Vielfachheit. */
function separateMultiplicities(
    polynomial: Polynomial,
): { readonly factor: Polynomial; readonly multiplicity: number }[] {
    const factors: { factor: Polynomial; multiplicity: number }[] = [];
    let repeated = commonDivisor(polynomial, derivative(polynomial));
    let distinct = quotientOf(polynomial, repeated);
    for (let multiplicity = 1; degree(distinct) > 0; multiplicity += 1) {
        const next = commonDivisor(repeated, derivative(repeated));
        const higher = quotientOf(repeated, next);
        const factor = quotientOf(distinct, higher);
        if (degree(factor) > 0) factors.push({ factor, multiplicity });
        repeated = next;
        distinct = higher;
    }
    return factors;
}

/**
 * Trennt die Nullstelle 0 und alle Paare ±ζ ab. In den Teilen lässt sich beweisen, ob eine
 * Nullstelle genau auf der imaginären Achse liegt.
 */
function separateSymmetric(polynomial: Polynomial): Polynomial[] {
    const [constant = 0n, ...others] = polynomial;
    if (constant === 0n) return [[0n, 1n], ...separateSymmetric(others)];
    const mirrored = polynomial.map((value, index) => (index % 2 === 0 ? value : -value));
    const symmetric = commonDivisor(polynomial, mirrored);
    return [symmetric, quotientOf(polynomial, symmetric)].filter((part) => degree(part) > 0);
}

/** Teiler eines Polynoms mit seinen Nullstellen; von konjugierten steht nur die obere da. */
export interface RootGroup {
    readonly polynomial: Polynomial;
    readonly roots: readonly IsolatedRoot[];
    readonly multiplicity: number;
}

const fixedMultiply = (a: bigint, b: bigint, bits: number): bigint => (a * b) >> BigInt(bits);

/** ∏(x − ζ) über die Nullstellen und ihre Konjugierten, mit `bits` Nachkommabits */
function expandRoots(roots: readonly IsolatedRoot[], bits: number): bigint[] {
    const align = (value: bigint, exponent: number): bigint =>
        exponent + bits >= 0 ? value << BigInt(exponent + bits) : value >> BigInt(-exponent - bits);
    let product = [1n << BigInt(bits)];
    for (const { re, im, exponent } of roots) {
        const [x, y] = [align(re, exponent), align(im, exponent)];
        const lower =
            y === 0n ? [-x] : [fixedMultiply(x, x, bits) + fixedMultiply(y, y, bits), -2n * x];
        const shift = lower.length;
        product = Array.from({ length: product.length + shift }, (_, index) =>
            lower.reduce(
                (sum, value, offset) =>
                    sum + fixedMultiply(value, product[index - offset] ?? 0n, bits),
                product[index - shift] ?? 0n,
            ),
        );
    }
    return product;
}

/** Alle Auswahlen von `count` Einträgen */
function* selections<T>(items: readonly T[], count: number): Generator<readonly T[]> {
    if (count === 0) yield [];
    else {
        for (const [index, item] of items.entries()) {
            for (const tail of selections(items.slice(index + 1), count - 1)) yield [item, ...tail];
        }
    }
}

/**
 * Spaltet Teiler mit höchstens `limit` Nullstellen ab, Konjugierte als eine gezählt. Jeder Teiler
 * mit ganzen Koeffizienten ist, mit dem Leitkoeffizienten erweitert, ein Produkt aus Linearfaktoren
 * mit ganzen Koeffizienten. Die Nullstellen sind so genau bekannt, dass die richtige Auswahl fast
 * ganze Koeffizienten hat. Umgekehrt genügt das nicht: Auch eine falsche kann zufällig nahe an einem
 * Teiler liegen, deshalb wird nach der Division die Zugehörigkeit bewiesen.
 */
function splitRoots(polynomial: Polynomial, limit: number): Omit<RootGroup, 'multiplicity'>[] {
    if (degree(polynomial) === 1) {
        return [{ polynomial, roots: [] }];
    }
    const lead = leading(polynomial);
    const highest = Math.min(degree(polynomial), 2 * limit);
    // Ein Fehler ε der Nullstellen ändert einen Koeffizienten höchstens um lead·n·ε·(2,2·R)ⁿ⁻¹.
    const growth = (highest - 1) * (1.2 + Math.max(0, magnitudeOf(polynomial) + 1));
    const bits = bitLength(lead) + bitLength(BigInt(highest)) + Math.ceil(growth) + 4;
    const isolated = isolateRoots(polynomial, { absolute: bits, relative: DOUBLE_BITS });
    const fraction = Math.max(bits + 8, ...isolated.map(({ exponent }) => -exponent));
    const isNearInteger = (value: bigint): boolean => {
        const rest = (lead * value) & ((1n << BigInt(fraction)) - 1n);
        const margin = 1n << BigInt(fraction - 3);
        return rest <= margin || rest >= (1n << BigInt(fraction)) - margin;
    };
    const nearestInteger = (value: bigint): bigint =>
        (lead * value + (1n << BigInt(fraction - 1))) >> BigInt(fraction);

    const groups: Omit<RootGroup, 'multiplicity'>[] = [];
    let rest = polynomial;
    let open = isolated.filter(({ im }) => im >= 0n);
    const split = (count: number): boolean => {
        for (const roots of selections(open, count)) {
            const product = expandRoots(roots, fraction);
            if (!product.every(isNearInteger)) continue;
            const divisor = primitive(product.map(nearestInteger));
            const { quotient, rest: remainder } = divide(rest, divisor);
            if (remainder.some((value) => value !== 0n)) continue;
            if (!areRootsOf(divisor, roots, isolated)) continue;
            groups.push({ polynomial: divisor, roots });
            rest = primitive(quotient);
            open = open.filter((root) => !roots.includes(root));
            return true;
        }
        return false;
    };
    for (let count = 1; count <= limit && count <= open.length / 2;) {
        if (!split(count)) count += 1;
    }
    if (open.length > 0) groups.push({ polynomial: rest, roots: open });
    return groups;
}

/**
 * Nullstellen nach Teilern geordnet, die höchstens `limit` von ihnen enthalten; was sich so nicht
 * weiter zerlegen lässt, bleibt beisammen. Mit 1 stehen alle rationalen für sich.
 */
export function groupRoots(polynomial: Polynomial, limit: number): RootGroup[] {
    return separateMultiplicities(primitive(polynomial)).flatMap(({ factor, multiplicity }) =>
        separateSymmetric(factor)
            .flatMap((part) => splitRoots(part, limit))
            .map((group) => ({ ...group, multiplicity })),
    );
}

/** Zerlegung in unzerlegbare Faktoren über den rationalen Zahlen; der Aufwand wächst mit 2ⁿ. */
export const factorRoots = (polynomial: Polynomial): RootGroup[] =>
    groupRoots(polynomial, degree(polynomial));

/**
 * Zieht quadratische Faktoren aus der Wurzel: √12 = 2√3. Übrig bleiben kann nur das Quadrat einer
 * Primzahl über 10⁴, die neben einem weiteren solchen Primfaktor steht.
 */
function extractSquare(value: bigint): { readonly outside: bigint; readonly inside: bigint } {
    let outside = 1n;
    let inside = 1n;
    let rest = value;
    for (let factor = 2n; factor <= MAX_SQUARE_FACTOR && factor * factor <= rest; factor += 1n) {
        let isOdd = false;
        while (rest % factor === 0n) {
            rest /= factor;
            if (isOdd) outside *= factor;
            isOdd = !isOdd;
        }
        if (isOdd) inside *= factor;
    }
    const root = integerRoot(rest);
    return root * root === rest
        ? { outside: outside * root, inside }
        : { outside, inside: inside * rest };
}

/**
 * Schreibt die Lösungen von ax² + bx + c = 0 mit Wurzel, zum Beispiel (5 ± √33)/2. Das Pluszeichen
 * gehört zum größeren Realteil oder zum positiven Imaginärteil.
 */
export function formatRadicals([c = 0n, b = 0n, a = 1n]: Polynomial): readonly [
    plus: string,
    minus: string,
] {
    const discriminant = b * b - 4n * a * c;
    const { outside, inside } = extractSquare(absolute(discriminant));
    const divisor = greatestCommonDivisor(greatestCommonDivisor(b, outside), 2n * a);
    const [center, factor, below] = [-b / divisor, outside / divisor, (2n * a) / divisor];

    const symbol = (discriminant < 0n ? 'i' : '') + (inside === 1n ? '' : `√${inside}`);
    const magnitude = `${factor === 1n ? '' : factor}${symbol}`;
    const write = (sign: '+' | '-'): string => {
        if (center === 0n) {
            const text = `${sign === '-' ? '-' : ''}${magnitude}`;
            return below === 1n ? text : `${text}/${below}`;
        }
        const text = `${center} ${sign} ${magnitude}`;
        return below === 1n ? text : `(${text})/${below}`;
    };
    return [write('+'), write('-')];
}

/** Näherung einer Nullstelle als Bruch; er gilt auf mindestens `DOUBLE_BITS` Bits. */
export const scaleBy = (value: bigint, exponent: number): Rational =>
    exponent < 0 ? rational(value, 1n << BigInt(-exponent)) : rational(value << BigInt(exponent));

/** Die Nullstellen eines Faktors: rational genau, sonst als Gleitkommazahl, bei Grad 2 mit Wurzel */
function valuesOf({ polynomial, roots }: Pick<RootGroup, 'polynomial' | 'roots'>): Root[] {
    const [constant = 0n, linear = 1n] = polynomial;
    if (degree(polynomial) === 1) return [{ re: rational(-constant, linear), im: 0 }];
    const radicals = degree(polynomial) === 2 ? formatRadicals(polynomial) : [];
    return roots
        .flatMap((root): Root[] => {
            const [re = 0, im = 0] = [root.re, root.im].map((part) =>
                toNumber(scaleBy(part, root.exponent)),
            );
            return im === 0
                ? [{ re, im: 0 }]
                : [
                      { re, im },
                      { re, im: -im },
                  ];
        })
        .sort((a, b) => Number(b.re) - Number(a.re))
        .map((root, index) => {
            const radical = radicals[index];
            return radical === undefined ? root : { ...root, radical };
        });
}

/** Alle Nullstellen mit Vielfachheit; rationale exakt, übrige auf volle Gleitkommagenauigkeit. */
export function findRoots(polynomial: Polynomial): PolynomialRoot[] {
    return groupRoots(polynomial, 1).flatMap((group) =>
        valuesOf(group).map((root) => ({ ...root, multiplicity: group.multiplicity })),
    );
}
