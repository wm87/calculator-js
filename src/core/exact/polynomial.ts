import {
    absolute,
    fromNumber,
    greatestCommonDivisor,
    multiply,
    rational,
    round,
    toNumber,
    type Rational,
} from './rational.ts';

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

const MAX_ITERATIONS = 200;
/** Zulässiger Fehler verfeinerter Nullstellen, relativ zur größten. */
const ROOT_TOLERANCE = 1e-10;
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

type Complex<T> = readonly [re: T, im: T];

/**
 * Horner-Schema an der komplexen Stelle point/scale. Alles bleibt ganzzahlig, deshalb muss nichts
 * gekürzt werden: `value` ist um scaleⁿ und `slope` um scaleⁿ⁻¹ vergrößert.
 */
function evaluateExactly(
    polynomial: Polynomial,
    [x, y]: Complex<bigint>,
    scale: bigint,
): { readonly value: Complex<bigint>; readonly slope: Complex<bigint> } {
    const times = ([a, b]: Complex<bigint>): Complex<bigint> => [a * x - b * y, a * y + b * x];
    let value: Complex<bigint> = [0n, 0n];
    let slope: Complex<bigint> = [0n, 0n];
    let weight = 1n;
    for (const coefficient of polynomial.toReversed()) {
        const [slopeRe, slopeIm] = times(slope);
        slope = [slopeRe + value[0], slopeIm + value[1]];
        const [re, im] = times(value);
        value = [re + coefficient * weight, im];
        weight *= scale;
    }
    return { value, slope };
}

/** Newton-Schritt mit exakt berechnetem Quotienten; er verdoppelt etwa die gültigen Stellen. */
function refine(polynomial: Polynomial, [re, im]: Complex<number>): Complex<number> {
    const [x, y] = [fromNumber(re), fromNumber(im)];
    // Beide Nenner sind Zweierpotenzen, der größere ist also der gemeinsame.
    const scale = x.d > y.d ? x.d : y.d;
    const point: Complex<bigint> = [x.n * (scale / x.d), y.n * (scale / y.d)];
    const { value, slope } = evaluateExactly(polynomial, point, scale);
    const [a, b] = value;
    const [c, d] = slope;
    const norm = (c * c + d * d) * scale;
    if (norm === 0n) return [re, im];
    return [
        re - toNumber({ n: a * c + b * d, d: norm }),
        im - toNumber({ n: b * c - a * d, d: norm }),
    ];
}

/** Näherungen aller Nullstellen gleichzeitig (Verfahren von Aberth und Ehrlich). */
function approximateRoots(polynomial: Polynomial): Complex<number>[] {
    const lead = leading(polynomial);
    const coefficients = polynomial.map((value) => toNumber(rational(value, lead))).reverse();
    const count = degree(polynomial);
    const radius = Math.max(
        Number.MIN_VALUE,
        ...coefficients.slice(1).map((value, index) => Math.abs(value) ** (1 / (index + 1))),
    );
    const roots = Array.from({ length: count }, (_, index): Complex<number> => {
        // Der Versatz verhindert symmetrische Startwerte, die nie auseinanderfinden.
        const angle = (2 * Math.PI * index) / count + 0.4;
        return [radius * Math.cos(angle), radius * Math.sin(angle)];
    });

    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
        let change = 0;
        for (const [index, [x, y]] of roots.entries()) {
            // Wert p + qi und Ableitung dp + dqi nach Horner
            let [p, q, dp, dq] = [0, 0, 0, 0];
            for (const coefficient of coefficients) {
                [dp, dq] = [dp * x - dq * y + p, dp * y + dq * x + q];
                [p, q] = [p * x - q * y + coefficient, p * y + q * x];
            }
            const slope = dp * dp + dq * dq;
            const [nx, ny] = [(p * dp + q * dq) / slope, (q * dp - p * dq) / slope];

            // Abstoßung durch die übrigen Näherungen, damit keine zwei zusammenfallen
            let [sx, sy] = [0, 0];
            for (const [other, [ox, oy]] of roots.entries()) {
                if (other === index) continue;
                const distance = (x - ox) ** 2 + (y - oy) ** 2;
                sx += (x - ox) / distance;
                sy -= (y - oy) / distance;
            }
            const [ex, ey] = [1 - nx * sx + ny * sy, -nx * sy - ny * sx];
            const norm = ex * ex + ey * ey;
            const [cx, cy] = [(nx * ex + ny * ey) / norm, (ny * ex - nx * ey) / norm];
            if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
            roots[index] = [x - cx, y - cy];
            change = Math.max(change, Math.hypot(cx, cy));
        }
        if (change <= radius * Number.EPSILON) break;
    }
    return roots;
}

/**
 * Der Nenner jeder rationalen Nullstelle teilt den Leitkoeffizienten; das macht sie erkennbar. Die
 * Toleranz verhindert, dass eine irrationale Nachbarin mit ihr verwechselt wird.
 */
function recognizeRational(
    polynomial: Polynomial,
    value: number,
    tolerance: number,
): Rational | null {
    const lead = leading(polynomial);
    const candidate = rational(round(multiply(fromNumber(value), rational(lead))), lead);
    if (Math.abs(toNumber(candidate) - value) > tolerance) return null;
    const [remainder] = evaluateExactly(polynomial, [candidate.n, 0n], candidate.d).value;
    return remainder === 0n ? candidate : null;
}

/** Zieht den größten quadratischen Faktor aus der Wurzel: √12 = 2√3. */
function extractSquare(value: bigint): { readonly outside: bigint; readonly inside: bigint } {
    let outside = 1n;
    let inside = value;
    for (let factor = 2n; factor <= MAX_SQUARE_FACTOR && factor * factor <= inside; factor += 1n) {
        while (inside % (factor * factor) === 0n) {
            inside /= factor * factor;
            outside *= factor;
        }
    }
    return { outside, inside };
}

/** Schreibt die Lösungen von ax² + bx + c = 0 mit Wurzel, zum Beispiel (5 ± √33)/2. */
function formatRadicals(c: bigint, b: bigint, a: bigint): readonly [plus: string, minus: string] {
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

/** Nullstellen eines Faktors, der keine mehrfachen Nullstellen hat. */
function rootsOfFactor(factor: Polynomial): Root[] {
    const [constant = 0n, linear = 0n] = factor;
    if (degree(factor) === 1) return [{ re: rational(-constant, linear), im: 0 }];

    const approximations = approximateRoots(factor).map((root) =>
        refine(factor, refine(factor, root)),
    );
    const scale = Math.max(...approximations.map(([re, im]) => Math.hypot(re, im)));
    const tolerance = ROOT_TOLERANCE * scale;
    const exact: Root[] = [];
    const inexact: Root[] = [];
    let rest = factor;
    for (const [re, im] of approximations) {
        const isReal = Math.abs(im) <= tolerance;
        const recognized = isReal ? recognizeRational(factor, re, tolerance) : null;
        if (recognized === null) {
            inexact.push({ re, im: isReal ? 0 : im });
        } else {
            exact.push({ re: recognized, im: 0 });
            rest = quotientOf(rest, [-recognized.n, recognized.d]);
        }
    }

    const [c, b, a] = rest;
    if (rest.length !== 3 || c === undefined || b === undefined || a === undefined) {
        return [...exact, ...inexact];
    }
    // Das Pluszeichen gehört zum größeren Realteil oder zum positiven Imaginärteil.
    const [plus, minus] = formatRadicals(c, b, a);
    const isFirst = ({ re, im }: Root): boolean =>
        im === 0 ? inexact.every((other) => re >= other.re) : im > 0;
    return [
        ...exact,
        ...inexact.map((root) => ({ ...root, radical: isFirst(root) ? plus : minus })),
    ];
}

/** Alle Nullstellen mit Vielfachheit; rationale exakt, übrige auf volle Gleitkommagenauigkeit. */
export function findRoots(polynomial: Polynomial): PolynomialRoot[] {
    return separateMultiplicities(primitive(polynomial)).flatMap(({ factor, multiplicity }) =>
        rootsOfFactor(factor).map((root) => ({ ...root, multiplicity })),
    );
}
