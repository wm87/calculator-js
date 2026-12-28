import { Memo, spend } from '../budget.ts';
import {
    absolute,
    bitLength,
    bitsOf,
    greatestCommonDivisor,
    rational,
    type Rational,
} from './rational.ts';

/** Kleinere Primfaktoren werden durch Probedivision gefunden. */
const MAX_TRIAL = 10_000n;
/** Bis hierher wird vollständig zerlegt; der größte gesuchte Primfaktor hat dann neun Stellen. */
export const MAX_FACTORED = 10n ** 18n;
/** Mit diesen Basen irrt der Miller-Rabin-Test unterhalb von 3·10²⁴ nie. */
const WITNESSES = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n, 41n];
/** Exponenten, auf die ein Rest ohne kleine Primfaktoren als reine Potenz geprüft wird */
const ROOT_DEGREES = [2n, 3n, 5n, 7n, 11n, 13n];
/** So viele Schritte der Folge teilen sich einen größten gemeinsamen Teiler. */
const BATCH = 64;
/** Beim Vereinfachen kehren dieselben Zahlen ständig wieder. */
const MAX_REMEMBERED = 500;

type Factors = Map<bigint, bigint>;

function powerModulo(base: bigint, exponent: bigint, modulus: bigint): bigint {
    let result = 1n;
    let square = base % modulus;
    for (let rest = exponent; rest > 0n; rest >>= 1n) {
        if ((rest & 1n) === 1n) result = (result * square) % modulus;
        square = (square * square) % modulus;
    }
    return result;
}

/** Miller-Rabin-Test für ungerade Zahlen ohne kleine Primfaktoren */
function isPrime(value: bigint): boolean {
    let odd = value - 1n;
    let twos = 0;
    while (odd % 2n === 0n) {
        odd /= 2n;
        twos += 1;
    }
    return WITNESSES.every((witness) => {
        let current = powerModulo(witness, odd, value);
        if (current === 1n || current === value - 1n) return true;
        for (let step = 1; step < twos; step += 1) {
            current = (current * current) % value;
            if (current === value - 1n) return true;
        }
        return false;
    });
}

/** Echter Teiler einer zusammengesetzten Zahl nach Pollards Rho-Verfahren */
function findDivisor(value: bigint): bigint {
    for (let shift = 1n; ; shift += 1n) {
        const next = (x: bigint): bigint => (x * x + shift) % value;
        let [slow, fast] = [2n, 2n];
        let divisor = 1n;
        while (divisor === 1n) {
            const [startSlow, startFast] = [slow, fast];
            let differences = 1n;
            for (let step = 0; step < BATCH; step += 1) {
                slow = next(slow);
                fast = next(next(fast));
                differences = (differences * absolute(slow - fast)) % value;
            }
            divisor = greatestCommonDivisor(differences, value);
            if (divisor !== value) continue;
            // Mehrere Teiler fielen in denselben Block: ihn einzeln wiederholen.
            [slow, fast, divisor] = [startSlow, startFast, 1n];
            while (divisor === 1n) {
                slow = next(slow);
                fast = next(next(fast));
                divisor = greatestCommonDivisor(absolute(slow - fast), value);
            }
        }
        if (divisor !== value) return divisor;
    }
}

/** Teilt einen Faktor ganz heraus, für hohe Vielfachheiten mit p, p², p⁴ und so weiter. */
export function extract(value: bigint, factor: bigint): readonly [rest: bigint, count: number] {
    let [rest, count] = [value, 0];
    const steps: (readonly [power: bigint, count: number])[] = [];
    for (let [power, size] = [factor, 1]; rest % power === 0n; power *= power, size *= 2) {
        rest /= power;
        count += size;
        steps.push([power, size]);
    }
    for (const [power, size] of steps.toReversed()) {
        if (rest % power !== 0n) continue;
        rest /= power;
        count += size;
    }
    return [rest, count];
}

/** Größte ganze Zahl, deren Potenz `value` nicht übersteigt (Newton-Verfahren) */
function rootOf(value: bigint, degree: bigint): bigint {
    let current = 1n << (BigInt(value.toString(2).length) / degree + 1n);
    for (;;) {
        const next = ((degree - 1n) * current + value / current ** (degree - 1n)) / degree;
        if (next >= current) return current;
        current = next;
    }
}

function addFactor(factors: Factors, factor: bigint, multiplicity: bigint): void {
    factors.set(factor, (factors.get(factor) ?? 0n) + multiplicity);
}

/** Zerlegt eine Zahl, deren Primfaktoren alle größer als `MAX_TRIAL` sind. */
function splitLarge(value: bigint, multiplicity: bigint, factors: Factors): void {
    if (value === 1n) return;
    if (value < MAX_TRIAL * MAX_TRIAL) {
        addFactor(factors, value, multiplicity);
        return;
    }
    for (const degree of ROOT_DEGREES) {
        if (MAX_TRIAL ** degree > value) break;
        const root = rootOf(value, degree);
        if (root ** degree === value) {
            splitLarge(root, degree * multiplicity, factors);
            return;
        }
    }
    if (value > MAX_FACTORED || isPrime(value)) {
        addFactor(factors, value, multiplicity);
        return;
    }
    const divisor = findDivisor(value);
    splitLarge(divisor, multiplicity, factors);
    splitLarge(value / divisor, multiplicity, factors);
}

const remembered = new Map<bigint, ReadonlyMap<bigint, bigint>>();

function factorizeInteger(value: bigint): ReadonlyMap<bigint, bigint> {
    const magnitude = absolute(value);
    const known = remembered.get(magnitude);
    if (known !== undefined) return known;
    const factors: Factors = new Map();
    let rest = magnitude;
    for (
        let prime = 2n;
        prime <= MAX_TRIAL && prime * prime <= rest;
        prime += prime > 2n ? 2n : 1n
    ) {
        if (rest % prime !== 0n) continue;
        const [next, count] = extract(rest, prime);
        addFactor(factors, prime, BigInt(count));
        rest = next;
    }
    splitLarge(rest, 1n, factors);
    if (remembered.size >= MAX_REMEMBERED) remembered.clear();
    remembered.set(magnitude, factors);
    return factors;
}

/**
 * Primfaktoren eines positiven Bruchs; die des Nenners haben negative Vielfachheit. Zähler und
 * Nenner bis 10¹⁸ werden vollständig zerlegt. Bei größeren Zahlen kann ein Faktor über 10⁸
 * zusammengesetzt sein, eine reine Potenz ist er bis zum Exponenten 16 nicht.
 */
export function factorize({ n, d }: Rational): Map<bigint, bigint> {
    const factors = new Map(factorizeInteger(n));
    for (const [prime, multiplicity] of factorizeInteger(d)) factors.set(prime, -multiplicity);
    return factors;
}

// --- Lange Zahlen --------------------------------------------------------------------------------

/** Größere Basen lassen sich mit Gleitkommazahlen nicht mehr sicher erraten. */
const MAX_ROOT_BITS = 40;
/** So viele Bits mal Probedivisionen kosten ungefähr einen Schritt. */
const DIVIDED_PER_STEP = 50_000;

let primes: readonly bigint[] | null = null;

function smallPrimes(): readonly bigint[] {
    if (primes !== null) return primes;
    const found: number[] = [];
    for (let candidate = 2; candidate < MAX_TRIAL; candidate += 1) {
        const isIndivisible = found.every(
            (prime) => prime * prime > candidate || candidate % prime !== 0,
        );
        if (isIndivisible) found.push(candidate);
    }
    primes = found.map(BigInt);
    return primes;
}

/** 10007³⁶⁵: Ein Rest ohne kleine Primfaktoren ist oft selbst eine hohe Potenz. */
function findRoot(value: bigint): readonly [base: bigint, exponent: number] {
    const bits = bitsOf(value);
    const highest = Math.floor(bits / bitsOf(MAX_TRIAL));
    for (let exponent = highest; exponent > 1; exponent -= 1) {
        if (bits / exponent > MAX_ROOT_BITS) break;
        const guess = 2 ** (bits / exponent);
        const base = Math.round(guess);
        if (Math.abs(guess - base) > 0.1) continue;
        spend(Math.ceil(bits / 1000));
        if (BigInt(base) ** BigInt(exponent) === value) return [BigInt(base), exponent];
    }
    return [value, 1];
}

const divided = new Memo<ReadonlyMap<bigint, number>>(500);

/**
 * Zerlegt eine positive ganze Zahl, auch eine mit Tausenden von Ziffern, so weit, wie es zum Schreiben
 * reicht: in Primfaktoren unter 10 000 und einen Rest, der eine hohe Potenz sein darf. Der Aufwand
 * ist gezählt.
 */
export function factorizeLong(value: bigint): ReadonlyMap<bigint, number> {
    if (value === 1n) return new Map();
    const key = value.toString(36);
    const known = divided.get(key);
    if (known !== undefined) return known;
    const counts = new Map<bigint, number>();
    const length = bitLength(value);
    let [rest, tried] = [value, 0];
    for (const prime of smallPrimes()) {
        if (prime * prime > rest) break;
        tried += 1;
        if (rest % prime !== 0n) continue;
        const [next, count] = extract(rest, prime);
        counts.set(prime, count);
        rest = next;
    }
    spend(Math.ceil((tried * length) / DIVIDED_PER_STEP));
    if (rest > 1n) {
        const [base, exponent] = findRoot(rest);
        counts.set(base, (counts.get(base) ?? 0) + exponent);
    }
    divided.set(key, counts);
    return counts;
}

/** Schreibt einen positiven Bruch als Potenz mit möglichst großem Exponenten: 1/8 = 2⁻³. */
export function pullRoot(value: Rational): { readonly base: Rational; readonly exponent: bigint } {
    const factors = factorize(value);
    const common = [...factors.values()].reduce(greatestCommonDivisor, 0n);
    if (common === 0n) return { base: value, exponent: 1n };
    const exponent = value.n < value.d ? -common : common;
    let [n, d] = [1n, 1n];
    for (const [prime, multiplicity] of factors) {
        const share = multiplicity / exponent;
        if (share > 0n) n *= prime ** share;
        else d *= prime ** -share;
    }
    return { base: rational(n, d), exponent };
}
