import { absolute, greatestCommonDivisor, rational, type Rational } from './rational.ts';

/** Größere Primfaktoren werden nicht gesucht; der Rest gilt dann als ein Faktor. */
const MAX_PRIME = 10_000n;

function factorizeInteger(value: bigint): Map<bigint, bigint> {
    const factors = new Map<bigint, bigint>();
    let rest = absolute(value);
    for (
        let prime = 2n;
        prime <= MAX_PRIME && prime * prime <= rest;
        prime += prime > 2n ? 2n : 1n
    ) {
        let multiplicity = 0n;
        while (rest % prime === 0n) {
            rest /= prime;
            multiplicity += 1n;
        }
        if (multiplicity > 0n) factors.set(prime, multiplicity);
    }
    if (rest > 1n) factors.set(rest, 1n);
    return factors;
}

/** Primfaktoren eines positiven Bruchs; die des Nenners haben negative Vielfachheit. */
export function factorize({ n, d }: Rational): Map<bigint, bigint> {
    const factors = factorizeInteger(n);
    for (const [prime, multiplicity] of factorizeInteger(d)) factors.set(prime, -multiplicity);
    return factors;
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
