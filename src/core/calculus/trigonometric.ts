import { affordable, Memo, spend, withBudget } from '../budget.ts';
import { greatestCommonDivisor, leastCommonMultiple, rational } from '../exact/rational.ts';
import { provenSign } from './identity.ts';
import { certainSign, preciseValue } from './precise.ts';
import { costOf, simplify } from './simplify.ts';
import {
    call,
    expand,
    fraction,
    integer,
    isFunction,
    isInteger,
    isNumber,
    isZero,
    negate,
    number,
    ONE,
    PI,
    product,
    quotient,
    subtermsOf,
    subtract,
    sum,
    termsOf,
    TWO,
    ZERO,
    type Term,
} from './term.ts';

/**
 * Terme aus sin, cos und tan von Vielfachen eines Winkels θ als Polynome in s = sin θ und c = cos θ.
 * Wegen s² = 1 − c² genügt die Form A(c) + s·B(c); sie ist eindeutig. Daraus folgen alle Nullstellen
 * und die kleinste Periode.
 */
export interface WavePolynomial {
    /** Koeffizienten von A und B, der konstante zuerst; ohne führende Nullen */
    readonly even: readonly Term[];
    readonly odd: readonly Term[];
}

export interface WaveFraction {
    readonly numerator: WavePolynomial;
    readonly denominator: WavePolynomial;
}

export interface WaveBasis {
    /** Der Winkel θ */
    readonly angle: Term;
    /** Zerlegt einen Winkel in n·θ + r mit konstantem r. */
    readonly split: (argument: Term) => readonly [count: number, rest: Term] | null;
}

/** Höhere Vielfache ergäben Polynome, deren Koeffizienten niemand mehr überblickt. */
const MAX_MULTIPLE = 60;
const MAX_DEGREE = 120;
/** Mit vielen irrationalen Koeffizienten ist die numerische Suche schneller und ebenso sicher. */
const BUDGET = 150_000;
const BUDGET_SHARE = 0.25;
/** So viele Koeffizienten lassen sich in der Zeit eines Schritts multiplizieren. */
const PRODUCTS_PER_STEP = 16;
/** Schritte für das Vereinfachen eines irrationalen Koeffizienten je Zeichen */
const STEPS_PER_SYMBOL = 25;

type Coefficients = readonly Term[];

// --- Polynome in c -------------------------------------------------------------------------------

/** Auch versteckte Nullen wie cos 20° − cos 40° − cos 80° müssen verschwinden. */
function isVanishing(term: Term): boolean {
    return provenSign(term) === 0;
}

function clean(coefficients: Coefficients): Term[] {
    const values = coefficients.map((value) => {
        if (isNumber(value)) return value;
        spend(Math.ceil(STEPS_PER_SYMBOL * costOf(value)));
        const simple = simplify(value);
        return isVanishing(simple) ? ZERO : simple;
    });
    return values.slice(0, values.findLastIndex((value) => !isZero(value)) + 1);
}

function addCoefficients(a: Coefficients, b: Coefficients): Term[] {
    const length = Math.max(a.length, b.length);
    return clean(Array.from({ length }, (_, index) => sum(a[index] ?? ZERO, b[index] ?? ZERO)));
}

function multiplyCoefficients(a: Coefficients, b: Coefficients): Term[] {
    if (a.length === 0 || b.length === 0) return [];
    const filled = [a, b].map((part) => part.filter((value) => !isZero(value)).length);
    spend(Math.ceil(filled.reduce((x, y) => x * y) / PRODUCTS_PER_STEP));
    const parts = Array.from({ length: a.length + b.length - 1 }, (): Term[] => []);
    for (const [i, left] of a.entries()) {
        if (isZero(left)) continue;
        for (const [j, right] of b.entries()) {
            if (!isZero(right)) parts[i + j]?.push(product(left, right));
        }
    }
    return clean(parts.map((part) => sum(...part)));
}

/** 1 − c² */
const SQUARED_SINE: Coefficients = [ONE, ZERO, integer(-1)];
const NOTHING: WavePolynomial = { even: [], odd: [] };
const UNIT: WavePolynomial = { even: [ONE], odd: [] };

const constant = (value: Term): WavePolynomial => ({ even: clean([value]), odd: [] });
export const isWaveZero = ({ even, odd }: WavePolynomial): boolean =>
    even.length === 0 && odd.length === 0;

const addWaves = (a: WavePolynomial, b: WavePolynomial): WavePolynomial => ({
    even: addCoefficients(a.even, b.even),
    odd: addCoefficients(a.odd, b.odd),
});

const multiplyWaves = (a: WavePolynomial, b: WavePolynomial): WavePolynomial => ({
    even: addCoefficients(
        multiplyCoefficients(a.even, b.even),
        multiplyCoefficients(SQUARED_SINE, multiplyCoefficients(a.odd, b.odd)),
    ),
    odd: addCoefficients(multiplyCoefficients(a.even, b.odd), multiplyCoefficients(a.odd, b.even)),
});

const isSameWave = (a: WavePolynomial, b: WavePolynomial): boolean =>
    (['even', 'odd'] as const).every(
        (part) =>
            a[part].length === b[part].length &&
            a[part].every((value, index) => value.key === b[part][index]?.key),
    );

/** Tschebyschow-Polynome: cos nθ = T_n(c) und sin nθ = s·U_(n−1)(c) */
function multipleAngle(count: number): { readonly cosine: Term[]; readonly sine: Term[] } {
    const twice: Coefficients = [ZERO, TWO];
    const next = (current: Term[], previous: Term[]): Term[] =>
        addCoefficients(multiplyCoefficients(twice, current), previous.map(negate));
    let [t0, t1]: [Term[], Term[]] = [[ONE], [ZERO, ONE]];
    let [u0, u1]: [Term[], Term[]] = [[], [ONE]];
    for (let index = 0; index < count; index += 1) {
        [t0, t1] = [t1, next(t1, t0)];
        [u0, u1] = [u1, next(u1, u0)];
    }
    return { cosine: t0, sine: u0 };
}

// --- Gemeinsamer Winkel --------------------------------------------------------------------------

/** Veränderlicher und konstanter Teil eines Winkels */
function splitAngle(argument: Term): readonly [moving: Term, rest: Term] {
    const parts = termsOf(expand(argument));
    return [
        sum(...parts.filter((part) => !part.isConstant)),
        sum(...parts.filter((part) => part.isConstant)),
    ];
}

/**
 * Winkel θ, von dem alle Argumente der Winkelfunktionen ganze Vielfache sind; `isRelevant` wählt
 * aus, welche Argumente zählen.
 */
export function waveBasisOf(
    term: Term,
    isRelevant: (argument: Term) => boolean = () => true,
): WaveBasis | null {
    const angles = new Map(
        subtermsOf(term).flatMap((part) =>
            isFunction(part, 'sin', 'cos', 'tan') && !part.isConstant && isRelevant(part.argument)
                ? [[part.argument.key, splitAngle(part.argument)] as const]
                : [],
        ),
    );
    const [first] = angles.values();
    if (first === undefined) return null;
    const [reference] = first;
    const ratios: { readonly ratio: ReturnType<typeof rational>; readonly rest: Term }[] = [];
    for (const [moving, rest] of angles.values()) {
        const ratio = simplify(quotient(moving, reference));
        if (!isNumber(ratio)) return null;
        ratios.push({ ratio: ratio.value, rest });
    }
    const unit = ratios.reduce(
        ({ n, d }, { ratio }) => ({
            n: greatestCommonDivisor(n, ratio.n),
            d: leastCommonMultiple(d, ratio.d),
        }),
        { n: 0n, d: 1n },
    );
    // gcd(a/b, c/d) = gcd(a·d, c·b)/(b·d), hier über den Hauptnenner aller Verhältnisse
    const numerator = ratios.reduce(
        (gcd, { ratio }) => greatestCommonDivisor(gcd, (ratio.n * unit.d) / ratio.d),
        0n,
    );
    const step = rational(numerator, unit.d);
    /** Das wievielte Vielfache es ist; NaN, wenn es keine Gleitkommazahl genau trifft, etwa 10³¹⁰ */
    const countOf = ({ n, d }: ReturnType<typeof rational>): number => {
        const exact = (n * step.d) / (d * step.n);
        const count = Number(exact);
        return Number.isFinite(count) && BigInt(count) === exact ? count : NaN;
    };
    // Die kleinste Verschiebung gehört zum Winkel, damit sin(x + 10°) ein einfacher Sinus bleibt.
    const counts = ratios.map(({ ratio }) => countOf(ratio));
    if (counts.some(Number.isNaN)) return null;
    const nearest = ratios.reduce((best, entry) =>
        Math.abs(countOf(entry.ratio)) < Math.abs(countOf(best.ratio)) ? entry : best,
    );
    const shift = product(nearest.rest, fraction(1, countOf(nearest.ratio)));
    const angle = sum(product(number(step), reference), shift);
    return {
        angle,
        split: (argument) => {
            const [moving, rest] = splitAngle(argument);
            const ratio = simplify(quotient(moving, reference));
            if (!isNumber(ratio)) return null;
            const count = countOf(ratio.value);
            if (Number.isNaN(count)) return null;
            return [count, simplify(subtract(rest, product(integer(count), shift)))];
        },
    };
}

// --- Übersetzung ---------------------------------------------------------------------------------

function waveOf(name: 'cos' | 'sin', count: number, rest: Term): WavePolynomial {
    const { cosine, sine } = multipleAngle(Math.abs(count));
    const signed = count < 0 ? sine.map(negate) : sine;
    const [c, s] = [call('cos', rest), call('sin', rest)];
    const scaled = (values: Coefficients, factor: Term): Term[] =>
        clean(values.map((value) => product(factor, value)));
    // sin(nθ + r) = cos r·sin nθ + sin r·cos nθ, cos(nθ + r) = cos r·cos nθ − sin r·sin nθ
    return name === 'sin'
        ? { even: scaled(cosine, s), odd: scaled(signed, c) }
        : { even: scaled(cosine, c), odd: scaled(signed, negate(s)) };
}

const whole = (numerator: WavePolynomial): WaveFraction => ({ numerator, denominator: UNIT });

function addFractions(a: WaveFraction, b: WaveFraction): WaveFraction {
    if (isSameWave(a.denominator, b.denominator)) {
        return { ...a, numerator: addWaves(a.numerator, b.numerator) };
    }
    return {
        numerator: addWaves(
            multiplyWaves(a.numerator, b.denominator),
            multiplyWaves(b.numerator, a.denominator),
        ),
        denominator: multiplyWaves(a.denominator, b.denominator),
    };
}

const multiplyFractions = (a: WaveFraction, b: WaveFraction): WaveFraction => ({
    numerator: multiplyWaves(a.numerator, b.numerator),
    denominator: multiplyWaves(a.denominator, b.denominator),
});

const degreeOf = ({ even, odd }: WavePolynomial): number => Math.max(even.length - 1, odd.length);

function powerOf(base: WaveFraction, exponent: number): WaveFraction | null {
    const { numerator, denominator } = base;
    if (exponent < 0 && isWaveZero(numerator)) return null;
    const count = Math.abs(exponent);
    if (count * Math.max(degreeOf(numerator), degreeOf(denominator)) > MAX_DEGREE) return null;
    const factor = exponent < 0 ? { numerator: denominator, denominator: numerator } : base;
    let result = whole(UNIT);
    for (let index = 0; index < count; index += 1) result = multiplyFractions(result, factor);
    return result;
}

function convert(term: Term, basis: WaveBasis): WaveFraction | null {
    if (term.isConstant) return whole(constant(term));
    switch (term.type) {
        case 'sum':
        case 'product': {
            const isSum = term.type === 'sum';
            let result = whole(isSum ? NOTHING : UNIT);
            for (const part of isSum ? term.terms : term.factors) {
                const next = convert(part, basis);
                if (next === null) return null;
                result = (isSum ? addFractions : multiplyFractions)(result, next);
                if (degreeOf(result.numerator) > MAX_DEGREE) return null;
            }
            return result;
        }
        case 'power': {
            const { base, exponent } = term;
            if (!isInteger(exponent)) return null;
            const inner = convert(base, basis);
            return inner === null ? null : powerOf(inner, Number(exponent.value.n));
        }
        case 'function': {
            if (!isFunction(term, 'sin', 'cos', 'tan')) return null;
            const parts = basis.split(term.argument);
            if (parts === null || Math.abs(parts[0]) > MAX_MULTIPLE) return null;
            if (term.name !== 'tan') return whole(waveOf(term.name, ...parts));
            return { numerator: waveOf('sin', ...parts), denominator: waveOf('cos', ...parts) };
        }
        default:
            return null;
    }
}

const remembered = new Memo<WaveFraction | null>(200);

/**
 * Bruch zweier Polynome in sin θ und cos θ; `null`, wenn x noch anders vorkommt oder der Aufwand zu
 * groß ist
 */
export function toWaveFraction(term: Term, basis: WaveBasis): WaveFraction | null {
    const key = `${basis.angle.key}|${term.key}`;
    let known = remembered.get(key);
    if (known === undefined) {
        known = withBudget(
            affordable(BUDGET, BUDGET_SHARE),
            () => convert(term, basis),
            () => null,
        );
        remembered.set(key, known);
    }
    return known;
}

/** Ob sich alles aufhebt wie bei sin(x + 10°) − sin x·cos 10° − cos x·sin 10° */
export function isWaveIdentity(term: Term): boolean {
    const basis = waveBasisOf(term);
    const fraction = basis === null ? null : toWaveFraction(term, basis);
    return fraction !== null && isWaveZero(fraction.numerator);
}

// --- Winkel zu einem Wert ------------------------------------------------------------------------

const DIRECT = { acos: 'cos', asin: 'sin', atan: 'tan' } as const;
/** Bis zu diesem Nenner werden Winkel als Bruchteil von π erkannt. */
const MAX_ANGLE_DENOMINATOR = 120;

/**
 * Umkehrfunktion, möglichst als Bruchteil von π: arccos(√(2 − √2)/2) ist 3π/8. Rationale Werte haben
 * nach Niven keine weiteren solchen Winkel als die bekannten.
 */
export function inverseAngle(name: keyof typeof DIRECT, value: Term): Term {
    const angle = call(name, value);
    if (isNumber(value) || !subtermsOf(angle).some((part) => isFunction(part, name))) return angle;
    const share = preciseValue(angle).value / Math.PI;
    for (let d = 1; d <= MAX_ANGLE_DENOMINATOR; d += 1) {
        const n = Math.round(share * d);
        if (!(Math.abs(share * d - n) < 1e-12 * d)) continue;
        // Der Arkustangens erreicht π/2 nie, auch wenn er für 10¹⁰⁰ gerundet so aussieht.
        if (name === 'atan' && 2 * Math.abs(n) === d) return angle;
        const simple = product(fraction(n, d), PI);
        const isSame = certainSign(subtract(call(DIRECT[name], simple), value)) === 0;
        return isSame ? simple : angle;
    }
    return angle;
}

// --- Umformungen für Nullstellen -----------------------------------------------------------------

/**
 * Dieselbe Funktion als C(s) + c·D(s): Gerade Potenzen von c werden zu Potenzen von 1 − s².
 */
export function bySine({ even, odd }: WavePolynomial): WavePolynomial {
    const byParity = (coefficients: Coefficients, parity: number): Term[] => {
        let result: Term[] = [];
        let square: Term[] = [ONE];
        for (let degree = parity; degree < coefficients.length; degree += 2) {
            const factor = [coefficients[degree] ?? ZERO];
            result = addCoefficients(result, multiplyCoefficients(factor, square));
            square = multiplyCoefficients(square, SQUARED_SINE);
        }
        return result;
    };
    const timesSine = (coefficients: Term[]): Term[] =>
        coefficients.length === 0 ? [] : [ZERO, ...coefficients];
    return {
        even: addCoefficients(byParity(even, 0), timesSine(byParity(odd, 0))),
        odd: addCoefficients(byParity(even, 1), timesSine(byParity(odd, 1))),
    };
}

/**
 * Mit t = tan(θ/2) ist s = 2t/(1 + t²) und c = (1 − t²)/(1 + t²). Das Ergebnis ist der Zähler; die
 * Stelle θ = π entspricht t = ∞ und fehlt darin.
 */
export function byHalfAngle(wave: WavePolynomial): Term[] {
    const degree = degreeOf(wave);
    const above: Coefficients = [ONE, ZERO, integer(-1)];
    const below: Coefficients = [ONE, ZERO, ONE];
    const powersOf = (base: Coefficients): Term[][] => {
        const powers: Term[][] = [[ONE]];
        for (let index = 1; index <= degree; index += 1) {
            powers.push(multiplyCoefficients(powers[index - 1] ?? [], base));
        }
        return powers;
    };
    const [cosines, scales] = [powersOf(above), powersOf(below)];
    const combine = (coefficients: Coefficients, total: number): Term[] =>
        coefficients.reduce<Term[]>((result, value, k) => {
            const factor = multiplyCoefficients(cosines[k] ?? [], scales[total - k] ?? []);
            return addCoefficients(result, multiplyCoefficients([value], factor));
        }, []);
    return addCoefficients(
        combine(wave.even, degree),
        multiplyCoefficients([ZERO, TWO], combine(wave.odd, degree - 1)),
    );
}

// --- Periode -------------------------------------------------------------------------------------

/** Frequenzen n, zu denen cos nθ oder sin nθ in der Fourier-Entwicklung vorkommt */
function frequenciesOf({ even, odd }: WavePolynomial): number[] {
    const found = new Set<number>();
    // Der höchste Grad gehört nur zu T_n; nach dem Abziehen folgt der nächste.
    const peel = (
        coefficients: Coefficients,
        basisOf: (n: number) => Term[],
        step: number,
    ): void => {
        let rest = [...coefficients];
        while (rest.length > 0) {
            const frequency = rest.length - 1 + step;
            found.add(frequency);
            const wave = basisOf(frequency);
            const factor = negate(quotient(rest.at(-1) ?? ZERO, wave.at(-1) ?? ONE));
            rest = addCoefficients(rest, multiplyCoefficients([factor], wave));
        }
    };
    peel(even, (n) => multipleAngle(n).cosine, 0);
    peel(odd, (n) => multipleAngle(n).sine, 1);
    return [...found];
}

/**
 * Größtes g, für das der Bruch schon die Periode 2π/g in θ hat; 0 bei Konstanten. Zähler und Nenner
 * bestehen aus Schwingungen e^(inθ). Bei der Verschiebung um 2π/g bekommen alle denselben Faktor,
 * wenn sich ihre Frequenzen um Vielfache von g unterscheiden, und er kürzt sich.
 */
export function foldOf({ numerator, denominator }: WaveFraction): number {
    const frequencies = [numerator, denominator]
        .flatMap(frequenciesOf)
        .flatMap((frequency) => [frequency, -frequency]);
    const [first = 0] = frequencies;
    return frequencies.reduce(
        (fold, frequency) => Number(greatestCommonDivisor(BigInt(fold), BigInt(frequency - first))),
        0,
    );
}
