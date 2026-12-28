import { spend } from '../budget.ts';
import { primitive, type Polynomial } from './polynomial.ts';
import { greatestCommonDivisor } from './rational.ts';

/**
 * Größter gemeinsamer Teiler ganzzahliger Polynome: Er wird modulo mehrerer Primzahlen mit
 * gewöhnlichen Zahlen bestimmt und dann zusammengesetzt. Meist ist er schon modulo der ersten
 * Primzahl konstant, und damit ist bewiesen, dass es keinen gemeinsamen Teiler gibt.
 */

/** Produkte zweier Reste bleiben unter 2⁵³ und damit genau. */
const LARGEST_MODULUS = 2 ** 26;
/** So viele Schritte des euklidischen Algorithmus kosten so viel wie ein gezählter Rechenschritt. */
const STEPS_PER_UNIT = 50;

/** Rest eines Polynoms modulo einer Primzahl, der konstante Koeffizient zuerst */
type Residue = readonly number[];

const primes: number[] = [];

function primeAt(index: number): number {
    while (primes.length <= index) {
        let candidate = (primes.at(-1) ?? LARGEST_MODULUS) - 1;
        while (!isPrime(candidate)) candidate -= 1;
        primes.push(candidate);
    }
    return primes[index] ?? 2;
}

function isPrime(value: number): boolean {
    for (let divisor = 2; divisor * divisor <= value; divisor += 1) {
        if (value % divisor === 0) return false;
    }
    return true;
}

function reduceModulo(polynomial: Polynomial, prime: number): number[] {
    const modulus = BigInt(prime);
    return polynomial.map((value) => {
        const rest = Number(value % modulus);
        return rest < 0 ? rest + prime : rest;
    });
}

/** Kehrwert modulo einer Primzahl (erweiterter euklidischer Algorithmus) */
function invert(value: number, prime: number): number {
    let [a, b] = [value, prime];
    let [x, y] = [1, 0];
    while (b !== 0) {
        const factor = Math.floor(a / b);
        [a, b] = [b, a - factor * b];
        [x, y] = [y, x - factor * y];
    }
    return x < 0 ? x + prime : x;
}

function trimZeros(polynomial: number[]): number[] {
    while (polynomial.at(-1) === 0) polynomial.pop();
    return polynomial;
}

/** Größter gemeinsamer Teiler modulo einer Primzahl mit Leitkoeffizient 1 */
function commonResidue(a: Residue, b: Residue, prime: number): Residue {
    let [x, y] = [[...a], [...b]];
    while (y.length > 0) {
        spend(Math.ceil((Math.max(1, x.length - y.length + 1) * y.length) / STEPS_PER_UNIT));
        const scale = invert(y.at(-1) ?? 1, prime);
        for (let shift = x.length - y.length; shift >= 0; shift -= 1) {
            const factor = ((x[shift + y.length - 1] ?? 0) * scale) % prime;
            if (factor === 0) continue;
            for (let index = 0; index < y.length; index += 1) {
                const difference = (x[shift + index] ?? 0) - ((factor * (y[index] ?? 0)) % prime);
                x[shift + index] = difference < 0 ? difference + prime : difference;
            }
        }
        [x, y] = [y, trimZeros(x.slice(0, y.length - 1))];
    }
    const scale = invert(x.at(-1) ?? 1, prime);
    return x.map((value) => (value * scale) % prime);
}

/** Ergänzt ein Polynom modulo `modulus` um seinen Rest modulo einer weiteren Primzahl. */
function combine(known: Polynomial, modulus: bigint, residue: Residue, prime: number): bigint[] {
    const inverse = invert(Number(modulus % BigInt(prime)), prime);
    const present = reduceModulo(known, prime);
    return known.map((value, index) => {
        const difference = ((residue[index] ?? 0) - (present[index] ?? 0) + prime) % prime;
        return value + modulus * BigInt((difference * inverse) % prime);
    });
}

function isDivisible(dividend: Polynomial, divisor: Polynomial): boolean {
    const lead = divisor.at(-1) ?? 1n;
    const offset = divisor.length - 1;
    const rest = [...dividend];
    spend(rest.length * divisor.length);
    for (let shift = rest.length - divisor.length; shift >= 0; shift -= 1) {
        const current = rest[shift + offset] ?? 0n;
        if (current === 0n) continue;
        // Nach dem Lemma von Gauß ist der Quotient zweier primitiver Polynome ganzzahlig.
        if (current % lead !== 0n) return false;
        const factor = current / lead;
        for (const [index, value] of divisor.entries()) {
            rest[shift + index] = (rest[shift + index] ?? 0n) - factor * value;
        }
    }
    return rest.every((value) => value === 0n);
}

/** Primitiver größter gemeinsamer Teiler zweier primitiver Polynome, beide nicht null */
export function commonIntegerDivisor(a: Polynomial, b: Polynomial): readonly bigint[] {
    // Der Leitkoeffizient des gesuchten Teilers teilt diese Zahl.
    const lead = greatestCommonDivisor(a.at(-1) ?? 1n, b.at(-1) ?? 1n);
    let modulus = 1n;
    let known: readonly bigint[] = [];
    let previous: readonly bigint[] = [];
    for (let index = 0; ; index += 1) {
        const prime = primeAt(index);
        const scale = Number(lead % BigInt(prime));
        if (scale === 0) continue;
        const [x, y] = [reduceModulo(a, prime), reduceModulo(b, prime)];
        // Ein verschwindender Leitkoeffizient veränderte den Grad des Teilers.
        if (x.at(-1) === 0 || y.at(-1) === 0) continue;
        const residue = commonResidue(x, y, prime).map((value) => (value * scale) % prime);
        if (residue.length === 1) return [1n];
        // Modulo ungünstiger Primzahlen ist der Grad zu groß; der kleinste ist der richtige.
        if (modulus !== 1n && residue.length > known.length) continue;
        if (modulus === 1n || residue.length < known.length) {
            known = residue.map(BigInt);
            modulus = BigInt(prime);
        } else {
            known = combine(known, modulus, residue, prime);
            modulus *= BigInt(prime);
        }
        const range = modulus;
        const lifted = known.map((value) => (2n * value > range ? value - range : value));
        // Geprüft wird erst, wenn eine weitere Primzahl nichts mehr ändert: Bei Tausenden von Ziffern
        // kostet schon der gemeinsame Teiler der Koeffizienten viel.
        const isSettled =
            lifted.length === previous.length &&
            lifted.every((value, position) => value === previous[position]);
        previous = lifted;
        if (!isSettled) continue;
        const candidate = primitive(lifted);
        if (isDivisible(a, candidate) && isDivisible(b, candidate)) return candidate;
    }
}
