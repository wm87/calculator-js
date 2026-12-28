import { spend, withBudget } from '../budget.ts';
import { CalculatorError } from '../errors.ts';
import { differentiate, type Step } from './differentiate.ts';
import { compareTerms, provenSign, type Agreement } from './identity.ts';
import {
    equation,
    looksLike,
    operator,
    reduced,
    solved,
    solveSummand,
    symbol,
    writeAsFactor,
    writeIntegral,
    writeIntegrals,
    writeTerm,
    type Context,
    type Integral,
    type Obstacle,
    type Strategy,
} from './integration/common.ts';
import { byChebyshev } from './integration/binomial.ts';
import { isProvablyNonElementary } from './integration/elementary.ts';
import {
    byFresnel,
    byIntegralFunctions,
    byLiouville,
    byRepeatedParts,
} from './integration/exponential.ts';
import {
    byAbsoluteFactor,
    byAbsoluteValue,
    byReflection,
    resolveAbsolutes,
    withoutKnownAbsolutes,
} from './integration/absolute.ts';
import { byParts, byPolynomialParts } from './integration/parts.ts';
import { byQuadraticRadical, bySquareRoot, withoutSquareRoots } from './integration/radical.ts';
import {
    byConstantQuadratic,
    byLinearFactors,
    byPartialFractions,
} from './integration/rational.ts';
import { byReduction } from './integration/reduction.ts';
import {
    byDerivativeDivides,
    byInverseFunction,
    byLogarithmShift,
    byPowerSubstitution,
    byRootSubstitution,
} from './integration/substitution.ts';
import { byPowerRule, byTable } from './integration/table.ts';
import {
    byAdditionTheorems,
    byBioche,
    byMultiplyingOut,
    byTangent,
    withoutTangent,
} from './integration/trigonometric.ts';
import { collectLogarithms, condenseLogarithms } from './logarithms.ts';
import { formatTerm, toText } from './notation.ts';
import { coefficientsOf } from './polynomials.ts';
import { certainSign } from './precise.ts';
import { costOf, simplify } from './simplify.ts';
import {
    call,
    equals,
    exp,
    expand,
    factorsOf,
    HALF,
    hasSpecialFunction,
    integer,
    isExponential,
    isFunction,
    isNegative,
    isOne,
    mapChildren,
    MINUS_ONE,
    negate,
    power,
    product,
    quotient,
    replace,
    splitConstant,
    splitPower,
    subtermsOf,
    subtract,
    sum,
    termsOf,
    TWO,
    variable,
    X,
    type Term,
    type VariableTerm,
} from './term.ts';

export type { Obstacle } from './integration/common.ts';

const MAX_DEPTH = 9;
/** Obergrenze für die Zahl untersuchter Teilintegrale, damit die Suche sicher endet */
const MAX_ATTEMPTS = 120;
/** Rechenschritte der ganzen Suche; meistens genügen 10 000, für x²⁰⁰·eˣ sind es 264 000. */
const MAX_STEPS = 280_000;
/** Teilintegrale, die viel umfangreicher sind als die Aufgabe, führen nicht zum Ziel. */
const MAX_GROWTH = 5;
const COST_ALLOWANCE = 40;
/**
 * Zeichen im Schlüssel eines Teilergebnisses, die einen Schritt kosten. Es wird noch mit Faktoren
 * multipliziert, eingesetzt und vereinfacht; bei ln(x)⁶⁰⁰ sind das jedes Mal Hunderte langer Zahlen.
 */
const RESULT_PER_STEP = 20;
const VARIABLE_NAMES = ['u', 'v', 'w', 't', 's', 'r', 'q', 'p', 'z'] as const;

/** Reihenfolge von eindeutigen zu aufwendigen Verfahren */
const STRATEGIES: readonly Strategy[] = [
    byTable,
    byPowerSubstitution,
    byPowerRule,
    byPartialFractions,
    byConstantQuadratic,
    byLinearFactors,
    bySum,
    byRepeatedParts,
    byLiouville,
    byIntegralFunctions,
    byFresnel,
    byAbsoluteValue,
    byAbsoluteFactor,
    byReduction,
    byLogarithmShift,
    byDerivativeDivides,
    byMultiplyingOut,
    byAdditionTheorems,
    bySquareRoot,
    byQuadraticRadical,
    byChebyshev,
    byParts,
    byReflection,
    byBioche,
    byTangent,
    byRootSubstitution,
    byInverseFunction,
    byPolynomialParts,
    byRewriting,
];

/** Linearität: Jeder Summand wird für sich integriert. */
function bySum(integrand: Term, { x, integrate }: Pick<Context, 'integrate' | 'x'>) {
    if (integrand.type !== 'sum') return null;
    const parts: Integral[] = [];
    for (const term of integrand.terms) {
        const part = solveSummand(term, integrate);
        if (part === null) return null;
        parts.push(part);
    }
    return {
        term: sum(...parts.map(({ term }) => term)),
        steps: [
            reduced('Summenregel', integrand, x, writeIntegrals(integrand.terms, x)),
            ...parts.flatMap(({ steps }) => steps),
        ],
    };
}

/** Hyperbelfunktionen durch e^x ausgedrückt */
function withoutHyperbolics(term: Term): Term {
    if (isFunction(term, 'sinh', 'cosh', 'tanh')) {
        const argument = withoutHyperbolics(term.argument);
        const [rising, falling] = [exp(argument), exp(negate(argument))];
        const sinh = product(HALF, subtract(rising, falling));
        const cosh = product(HALF, sum(rising, falling));
        if (term.name === 'sinh') return sinh;
        return term.name === 'cosh' ? cosh : quotient(sinh, cosh);
    }
    return mapChildren(term, withoutHyperbolics);
}

/** Letzter Versuch: gleichwertige Schreibweisen des Integranden */
function byRewriting(integrand: Term, { x, integrate }: Context): Integral | null {
    const forms = [
        expand(integrand),
        expand(withoutTangent(integrand)),
        expand(withoutHyperbolics(integrand)),
    ];
    for (const form of forms) {
        if (equals(form, integrand)) continue;
        const result = integrate(form);
        if (result === null) continue;
        return {
            term: result.term,
            steps: [reduced('Umformen', integrand, x, writeIntegral(form, x)), ...result.steps],
        };
    }
    return null;
}

/** Faktorregel: Konstante Faktoren stehen vor dem Integral. */
function withoutFactor(
    integrand: Term,
    x: VariableTerm,
    solve: (rest: Term) => Integral | null,
): Integral | null {
    if (integrand.isConstant) return solved('Potenzregel', integrand, x, product(integrand, x));
    const [factor, rest] = splitConstant(integrand);
    const result = solve(rest);
    if (result === null || isOne(factor)) return result;
    const term = product(factor, result.term);
    // ∫ 3x dx löst die Potenzregel auch mit Faktor in einer Zeile.
    if (rest.type === 'variable') return solved('Potenzregel', integrand, x, term);
    const outside = equals(factor, MINUS_ONE)
        ? [operator('−')]
        : [writeAsFactor(factor, true), operator('·')];
    const step = reduced('Faktorregel', integrand, x, ...outside, writeIntegral(rest, x));
    return { term, steps: [step, ...result.steps] };
}

class Integrator {
    readonly obstacles = new Set<Obstacle>();
    readonly #known = new Map<string, Integral | null>();
    readonly #maxCost: number;
    #attempts = 0;

    constructor(integrand: Term) {
        this.#maxCost = COST_ALLOWANCE + MAX_GROWTH * costOf(integrand);
    }

    solve(integrand: Term, x: VariableTerm, depth: number): Integral | null {
        return withoutFactor(integrand, x, (rest) => this.#search(rest, x, depth));
    }

    /**
     * Summe aus lauter Grundintegralen. Vereinfacht stünde sie auf einem gemeinsamen Nenner, und
     * der Weg führte über Umwege.
     */
    solveTermwise(integrand: Term, x: VariableTerm): Integral | null {
        const context = this.#createContext(x, 0);
        const integrate = (term: Term): Integral | null =>
            withoutFactor(term, x, (rest) => byTable(rest, context) ?? byPowerRule(rest, context));
        return bySum(integrand, { x, integrate });
    }

    #search(integrand: Term, x: VariableTerm, depth: number): Integral | null {
        const known = this.#known.get(integrand.key);
        if (known !== undefined) return known;
        this.#attempts += 1;
        if (depth > MAX_DEPTH || this.#attempts > MAX_ATTEMPTS) return null;
        if (costOf(integrand) > this.#maxCost) return null;
        // Solange gesucht wird, gilt das Teilintegral als ungelöst. Das verhindert Kreise.
        this.#known.set(integrand.key, null);

        const context = this.#createContext(x, depth);
        for (const strategy of STRATEGIES) {
            const result = strategy(integrand, context);
            if (result === null) continue;
            spend(Math.floor(result.term.key.length / RESULT_PER_STEP));
            this.#known.set(integrand.key, result);
            return result;
        }
        return null;
    }

    #createContext(x: VariableTerm, depth: number): Context {
        const nextVariable = variable(VARIABLE_NAMES[depth] ?? `u${depth}`);
        return {
            x,
            nextVariable,
            integrate: (term) => this.solve(term, x, depth + 1),
            // Nur für den Integranden selbst ist die Aussage bewiesen, nicht für Zwischenschritte.
            report: (obstacle) => {
                if (depth === 0) this.obstacles.add(obstacle);
            },
            substitute: (integrand, target, solve) => {
                const result = solve(this.#createContext(nextVariable, depth + 1));
                if (result === null) return null;
                const { conclusion = 'Rücksubstitution', steps } = result;
                const term = replace(result.term, nextVariable, target);
                return { term, steps: [...steps, ...solved(conclusion, integrand, x, term).steps] };
            },
        };
    }
}

export interface Antiderivative {
    /** Stammfunktion ohne Integrationskonstante */
    readonly term: Term;
    /** Ergebnis der Probe F′ = f; ein widerlegtes Ergebnis wird nie ausgegeben. */
    readonly proof: Exclude<Agreement, 'refuted'>;
    /** Enthält keine Integralfunktionen wie erf oder Si */
    readonly isElementary: boolean;
    /** Bewiesen, dass es keine elementare Schreibweise gibt */
    readonly isNonElementary: boolean;
    /** Entsteht erst beim Lesen: Ihn zu schreiben gehört zur Anzeige und nicht mehr zur Suche. */
    readonly steps: readonly Step[];
}

/**
 * Ob im Nenner eine Konstante steht, die null sein könnte wie ln 2 + ln 3 − ln 6. Beim Ableiten kürzt
 * sie sich weg, die Probe bemerkt sie also nicht.
 */
const mayDivideByZero = (term: Term): boolean =>
    subtermsOf(term).some(
        (part) =>
            part.type === 'power' &&
            part.base.isConstant &&
            isNegative(part.exponent) &&
            (provenSign(part.base) ?? 0) === 0,
    );

/**
 * Probe F′ = f. Bei Polynomen genügt der Vergleich der Koeffizienten: Für (x² − 3)³⁵ sind die
 * Zahlen dem allgemeinen Beweis zu groß, und an einzelnen Stellen heben sie sich zu stark auf.
 */
function verify(antiderivative: Term, integrand: Term): Agreement {
    if (mayDivideByZero(antiderivative)) return 'refuted';
    const derivative = withoutSquareRoots(differentiate(antiderivative), X);
    const expected = withoutSquareRoots(integrand, X);
    const isSamePolynomial = coefficientsOf(subtract(derivative, expected))?.length === 0;
    return isSamePolynomial ? 'proven' : compareTerms(derivative, expected);
}

export type IntegrationResult =
    | { readonly type: 'found'; readonly antiderivative: Antiderivative }
    /** Mit Begründung, falls sicher ist, dass es keine einfache Form gibt */
    | { readonly type: 'unknown'; readonly obstacle: Obstacle | null };

/** Lässt weg, was in der Integrationskonstanten aufgeht: Zahlen und Faktoren im Logarithmus. */
function dropConstants(term: Term): Term {
    return sum(
        ...termsOf(term)
            .filter((part) => !part.isConstant)
            .map((part) => {
                const [constant, rest] = splitConstant(part);
                if (!isFunction(rest, 'ln')) return part;
                const [scale, argument] = splitConstant(rest.argument);
                if (isOne(scale)) return part;
                // Nur der Betrag des Faktors geht in C auf, sein Vorzeichen gehört zum Argument.
                const sign = certainSign(scale);
                if (sign === null || sign === 0) return part;
                return product(constant, call('ln', product(integer(sign), argument)));
            }),
    );
}

/** r·e^u − r·e^(−u) = 2r·sinh(u), falls schon der Integrand Hyperbelfunktionen enthielt */
function asHyperbolics(term: Term): Term {
    const terms = [...termsOf(expand(term))];
    const result: Term[] = [];
    while (terms.length > 0) {
        const part = terms.shift();
        if (part === undefined) break;
        const exponential = factorsOf(part).find(isExponential);
        const mirrored =
            exponential === undefined
                ? null
                : product(quotient(part, exponential), power(exponential, MINUS_ONE));
        const index =
            mirrored === null
                ? -1
                : terms.findIndex((other) => {
                      return equals(other, mirrored) || equals(other, negate(mirrored));
                  });
        const partner = terms[index];
        if (exponential === undefined || mirrored === null || partner === undefined) {
            result.push(part);
            continue;
        }
        terms.splice(index, 1);
        const name = equals(partner, mirrored) ? 'cosh' : 'sinh';
        result.push(product(TWO, quotient(part, exponential), call(name, exponential.exponent)));
    }
    return sum(...result);
}

const hasDenominator = (term: Term): boolean =>
    factorsOf(term).some((factor) => isNegative(splitPower(factor)[1]));

/** Vereinfacht den Integranden vorab; der Rechenweg beginnt trotzdem mit der Aufgabe. */
function solveSimplified(integrator: Integrator, integrand: Term): Integral | null {
    const simplified = simplify(integrand);
    if (simplified.type !== 'sum') {
        const termwise = integrator.solveTermwise(integrand, X);
        if (termwise !== null) return termwise;
    }
    const result = integrator.solve(simplified, X, 0);
    if (result === null || looksLike(integrand, simplified)) return result;
    const isCancelled = hasDenominator(integrand) && !hasDenominator(simplified);
    const rule = isCancelled ? 'Kürzen' : 'Umformen';
    return {
        term: result.term,
        steps: [reduced(rule, integrand, X, writeIntegral(simplified, X)), ...result.steps],
    };
}

/** Letzte Zeile mit der ganzen Stammfunktion, falls sie nicht schon dort steht */
function conclude(steps: readonly Step[], integrand: Term, term: Term): readonly Step[] {
    const last = steps.at(-1);
    if (last === undefined || toText(last.formula).endsWith(` = ${formatTerm(term)}`)) return steps;
    const formula = equation(
        writeIntegral(integrand, X),
        writeTerm(term),
        operator(' + '),
        symbol('C'),
    );
    return [...steps, { rule: 'Zusammenfassen', formula }];
}

/** Schreibweisen der gefundenen Stammfunktion, die kürzeste zuerst */
function spellingsOf(antiderivative: Term, integrand: Term): readonly Term[] {
    const plain = dropConstants(withoutKnownAbsolutes(antiderivative, integrand));
    const isHyperbolic = subtermsOf(integrand).some((part) => isFunction(part, 'sinh', 'cosh'));
    const readable = isHyperbolic ? asHyperbolics(plain) : plain;
    const short = condenseLogarithms(dropConstants(simplify(readable)));
    return [dropConstants(collectLogarithms(short)), plain];
}

/** Sucht eine Stammfunktion und bestätigt sie durch Ableiten. */
export const findAntiderivative = (integrand: Term): IntegrationResult =>
    withBudget(
        MAX_STEPS,
        () => search(integrand),
        () => ({ type: 'unknown', obstacle: null }),
    );

function search(integrand: Term): IntegrationResult {
    // Beides sind dieselben Funktionen, wo der Integrand definiert ist.
    const { term: plainIntegrand, steps: preparation } = resolveAbsolutes(integrand);
    const integrator = new Integrator(plainIntegrand);
    let found: { readonly steps: readonly Step[]; readonly terms: readonly Term[] } | null = null;
    try {
        const result = solveSimplified(integrator, plainIntegrand);
        found = result && { ...result, terms: spellingsOf(result.term, plainIntegrand) };
    } catch (error) {
        // Zu große Zahlen oder nicht definierte Konstanten beenden nur diese Suche.
        if (!(error instanceof CalculatorError)) throw error;
    }
    const obstacle = [...integrator.obstacles][0] ?? null;
    if (found === null) return { type: 'unknown', obstacle };

    const { terms, steps } = found;
    for (const term of terms) {
        const proof = verify(term, plainIntegrand);
        if (proof === 'refuted') continue;
        return {
            type: 'found',
            antiderivative: {
                term,
                proof,
                isElementary: !hasSpecialFunction(term),
                isNonElementary: isProvablyNonElementary(term),
                get steps() {
                    return conclude([...preparation, ...steps], integrand, term);
                },
            },
        };
    }
    return { type: 'unknown', obstacle: null };
}
