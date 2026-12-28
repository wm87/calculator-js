import { convergenceAt, limitOf, type Convergence, type Location } from '../asymptotics.ts';
import { derivativeOf } from '../differentiate.ts';
import { certainSign } from '../precise.ts';
import { simplify } from '../simplify.ts';
import {
    call,
    expand,
    factorsOf,
    HALF,
    isFunction,
    isInteger,
    isNegative,
    negate,
    ONE,
    product,
    quotient,
    splitPower,
    subtermsOf,
    subtract,
    sum,
    termsOf,
    ZERO,
    type Term,
} from '../term.ts';

/**
 * Konvergenz von Schwingungen, die zu langsam abklingen, um absolut integrierbar zu sein, etwa
 * x·sin(x)/(x² + 1). Der Integrand wird dazu als Summe von Wellen A(x)·sin(g(x)) und A(x)·cos(g(x))
 * und einem Rest ohne Schwingung geschrieben.
 *
 * Mit u = g(x) ist ∫ A·sin(g) dx = ∫ (A/g′)·sin(u) du. Nach Dirichlet konvergiert das, wenn g gegen
 * ±∞ und A/g′ monoton gegen 0 geht. Ohne Winkelfunktionen liegen A und g in einem Hardy-Körper; jede
 * Funktion daraus ist ab einer Stelle monoton, und es genügt der Grenzwert.
 */

/** Mehr Wellen entstehen nur aus hohen Potenzen wie sin(x)⁴⁰. */
const MAX_WAVES = 200;

type WaveName = 'cos' | 'sin';

interface Wave {
    readonly name: WaveName;
    /** Konstant für den Teil ohne Schwingung */
    readonly phase: Term;
    readonly amplitude: Term;
}

/** Diese Funktionen schwingen selbst; mit ihnen gäbe es keine Monotonie. */
const isSteady = (term: Term): boolean =>
    subtermsOf(term).every(
        (part) => part.isConstant || !isFunction(part, 'C', 'Ci', 'S', 'Si', 'cos', 'sin', 'tan'),
    );

/** Zieht das Vorzeichen aus dem Winkel: sin(−u) = −sin u und cos(−u) = cos u */
function wave(name: WaveName, angle: Term, amplitude: Term): Wave {
    const phase = simplify(angle);
    if (!isNegative(phase)) return { name, phase, amplitude };
    return {
        name,
        phase: negate(phase),
        amplitude: name === 'sin' ? negate(amplitude) : amplitude,
    };
}

/** Produkt zweier Wellen als Summe, etwa sin a·sin b = ½·cos(a − b) − ½·cos(a + b) */
function multiplyBy({ name, phase, amplitude }: Wave, other: WaveName, angle: Term): Wave[] {
    const half = product(HALF, amplitude);
    const [difference, total] = [subtract(phase, angle), sum(phase, angle)];
    if (name === other) {
        const last = name === 'sin' ? negate(half) : half;
        return [wave('cos', difference, half), wave('cos', total, last)];
    }
    const first = name === 'sin' ? half : negate(half);
    return [wave('sin', difference, first), wave('sin', total, half)];
}

/** Wellen eines Produkts; `null`, wenn ein Faktor weder Welle noch frei von Schwingungen ist */
function wavesOfProduct(term: Term): readonly Wave[] | null {
    let waves: readonly Wave[] = [{ name: 'cos', phase: ZERO, amplitude: ONE }];
    const steady: Term[] = [];
    for (const factor of factorsOf(term)) {
        const [base, exponent] = splitPower(factor);
        if (isSteady(factor)) {
            steady.push(factor);
            continue;
        }
        if (!isFunction(base, 'cos', 'sin') || !isSteady(base.argument)) return null;
        if (!isInteger(exponent) || exponent.value.n <= 0n) return null;
        for (let count = exponent.value.n; count > 0n; count -= 1n) {
            waves = waves.flatMap((part) => multiplyBy(part, base.name, base.argument));
            if (waves.length > MAX_WAVES) return null;
        }
    }
    return waves.map((part) => ({ ...part, amplitude: product(part.amplitude, ...steady) }));
}

/** Alle Wellen des Integranden, gleiche zusammengefasst */
function wavesOf(integrand: Term): readonly Wave[] | null {
    const collected = new Map<string, { readonly wave: Wave; readonly amplitudes: Term[] }>();
    for (const term of termsOf(expand(integrand))) {
        const waves = wavesOfProduct(term);
        if (waves === null) return null;
        for (const part of waves) {
            const key = `${part.name} ${part.phase.key}`;
            const known = collected.get(key);
            if (known === undefined) {
                collected.set(key, { wave: part, amplitudes: [part.amplitude] });
            } else known.amplitudes.push(part.amplitude);
        }
    }
    return [...collected.values()].map(({ wave: part, amplitudes }) => ({
        ...part,
        amplitude: simplify(sum(...amplitudes)),
    }));
}

function converges({ phase, amplitude }: Wave, location: Location): boolean {
    if (limitOf(phase, location).type !== 'infinite') return false;
    const limit = limitOf(simplify(quotient(amplitude, derivativeOf(phase))), location);
    return limit.type === 'finite' && certainSign(limit.value) === 0;
}

/** Urteil nach dem Dirichlet-Kriterium, wo die führende Ordnung allein nichts entscheidet */
export function convergenceOfWaves(integrand: Term, location: Location): Convergence {
    const waves = wavesOf(integrand);
    if (waves === null) return { type: 'unknown' };
    const moving = waves.filter(({ phase }) => !phase.isConstant);
    if (moving.length === 0 || !moving.every((part) => converges(part, location))) {
        return { type: 'unknown' };
    }
    const still = waves.filter(({ phase }) => phase.isConstant);
    const rest = simplify(
        sum(...still.map(({ name, phase, amplitude }) => product(amplitude, call(name, phase)))),
    );
    // In sin(x)²/x = 1/(2x) − cos(2x)/(2x) entscheidet der Teil ohne Schwingung.
    const verdict = convergenceAt(rest, location);
    return verdict.type === 'converges' ? { type: 'converges', leading: null } : verdict;
}
