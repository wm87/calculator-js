import { CalculatorError } from '../errors.ts';
import { differentiate, type Step } from './differentiate.ts';
import { compareTerms, type Agreement } from './identity.ts';
import {
    equation,
    operator,
    reduced,
    writeAsFactor,
    writeIntegral,
    writeTerm,
    type Context,
    type Integral,
    type Notation,
    type Obstacle,
    type Strategy,
} from './integration/common.ts';
import { byChebyshev } from './integration/binomial.ts';
import {
    byFresnel,
    byIntegralFunctions,
    byLiouville,
    byRepeatedParts,
} from './integration/exponential.ts';
import { byParts, byPolynomialParts } from './integration/parts.ts';
import { byQuadraticRadical } from './integration/radical.ts';
import { byConstantQuadratic, byPartialFractions } from './integration/rational.ts';
import {
    byAbsoluteValue,
    byDerivativeDivides,
    byInverseFunction,
    byRootSubstitution,
} from './integration/substitution.ts';
import { byPowerRule, byTable } from './integration/table.ts';
import {
    byAdditionTheorems,
    byBioche,
    byTangent,
    withoutTangent,
} from './integration/trigonometric.ts';
import { condenseLogarithms } from './logarithms.ts';
import { costOf, simplify } from './simplify.ts';
import {
    call,
    constantValue,
    equals,
    exp,
    expand,
    factorsOf,
    HALF,
    hasSpecialFunction,
    isExponential,
    isFunction,
    isNegative,
    isOne,
    mapChildren,
    MINUS_ONE,
    negate,
    ONE,
    power,
    product,
    quotient,
    replace,
    splitConstant,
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
/** Teilintegrale, die viel umfangreicher sind als die Aufgabe, führen nicht zum Ziel. */
const MAX_GROWTH = 5;
const COST_ALLOWANCE = 40;
const VARIABLE_NAMES = ['u', 'v', 'w', 't', 's', 'r', 'q', 'p', 'z'] as const;

/** Reihenfolge von eindeutigen zu aufwendigen Verfahren */
const STRATEGIES: readonly Strategy[] = [
    byTable,
    byPowerRule,
    byPartialFractions,
    byConstantQuadratic,
    bySum,
    byRepeatedParts,
    byLiouville,
    byIntegralFunctions,
    byFresnel,
    byAbsoluteValue,
    byDerivativeDivides,
    byAdditionTheorems,
    byQuadraticRadical,
    byChebyshev,
    byParts,
    byBioche,
    byTangent,
    byRootSubstitution,
    byInverseFunction,
    byPolynomialParts,
    byRewriting,
];

/** Linearität: Jeder Summand wird für sich integriert. */
function bySum(integrand: Term, { x, integrate }: Context): Integral | null {
    if (integrand.type !== 'sum') return null;
    const parts: Integral[] = [];
    for (const term of integrand.terms) {
        const part = integrate(term);
        if (part === null) return null;
        parts.push(part);
    }
    const right = integrand.terms.flatMap((term, index): Notation[] => {
        const isMinus = isNegative(term);
        const sign = isMinus ? (index === 0 ? '−' : ' − ') : index === 0 ? '' : ' + ';
        const integral = writeIntegral(isMinus ? negate(term) : term, x);
        return sign === '' ? [integral] : [operator(sign), integral];
    });
    return {
        term: sum(...parts.map(({ term }) => term)),
        steps: [
            reduced('Summenregel', integrand, x, ...right),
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

class Integrator {
    readonly obstacles = new Set<Obstacle>();
    readonly #known = new Map<string, Integral | null>();
    readonly #maxCost: number;
    #attempts = 0;

    constructor(integrand: Term) {
        this.#maxCost = COST_ALLOWANCE + MAX_GROWTH * costOf(integrand);
    }

    solve(integrand: Term, x: VariableTerm, depth: number): Integral | null {
        const [factor, rest] = splitConstant(integrand);
        if (integrand.isConstant) {
            const term = product(integrand, x);
            return {
                term,
                steps: [
                    {
                        rule: 'Potenzregel',
                        formula: equation(writeIntegral(integrand, x), writeTerm(term)),
                    },
                ],
            };
        }
        const result = this.#search(rest, x, depth);
        if (result === null || isOne(factor)) return result;
        const step = reduced(
            'Faktorregel',
            product(factor, rest),
            x,
            writeAsFactor(factor),
            operator('·'),
            writeIntegral(rest, x),
        );
        return {
            term: product(factor, result.term),
            steps: rest.type === 'variable' ? result.steps : [step, ...result.steps],
        };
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
            substitute: (target, solve) => {
                const result = solve(this.#createContext(nextVariable, depth + 1));
                if (result === null) return null;
                return {
                    term: replace(result.term, nextVariable, target),
                    steps: result.steps,
                };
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
    readonly steps: readonly Step[];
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
                const sign = constantValue(scale) < 0 ? MINUS_ONE : ONE;
                return product(constant, call('ln', product(sign, argument)));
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

/** Sucht eine Stammfunktion und bestätigt sie durch Ableiten. */
export function findAntiderivative(integrand: Term): IntegrationResult {
    const integrator = new Integrator(integrand);
    let result: Integral | null = null;
    try {
        result = integrator.solve(simplify(integrand), X, 0);
    } catch (error) {
        // Zu große Zahlen oder nicht definierte Konstanten beenden nur diese Suche.
        if (!(error instanceof CalculatorError)) throw error;
    }
    const obstacle = [...integrator.obstacles][0] ?? null;
    if (result === null) return { type: 'unknown', obstacle };

    const plain = dropConstants(result.term);
    const isHyperbolic = subtermsOf(integrand).some((part) => isFunction(part, 'sinh', 'cosh'));
    const readable = isHyperbolic ? asHyperbolics(plain) : plain;
    const tidy = dropConstants(condenseLogarithms(dropConstants(simplify(readable))));
    const candidates = [tidy, plain];
    for (const term of candidates) {
        const proof = compareTerms(differentiate(term), integrand);
        if (proof === 'refuted') continue;
        return {
            type: 'found',
            antiderivative: {
                term,
                proof,
                isElementary: !hasSpecialFunction(term),
                steps: result.steps,
            },
        };
    }
    return { type: 'unknown', obstacle: null };
}
