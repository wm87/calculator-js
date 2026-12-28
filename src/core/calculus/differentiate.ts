import {
    operator,
    parentheses,
    row,
    superscript,
    writeAsFactor,
    writeTerm,
    type Notation,
} from './notation.ts';
import { isMultipliedOut, isPolynomial } from './polynomials.ts';
import { simplify } from './simplify.ts';
import {
    call,
    exp,
    factorsOf,
    HALF,
    integer,
    isExponential,
    isNegative,
    isOne,
    negate,
    ONE,
    PI,
    power,
    product,
    quotient,
    reciprocal,
    splitConstant,
    splitPower,
    subtract,
    sum,
    TWO,
    ZERO,
    type FunctionName,
    type Term,
} from './term.ts';

/** Ein Schritt des Rechenwegs: angewandte Regel und die Gleichung dazu. */
export interface Step {
    readonly rule: string;
    readonly formula: Notation;
}

/** Ableitung der äußeren Funktion an der Stelle u */
function outerDerivative(name: FunctionName, u: Term): Term {
    // Erst bei Bedarf: Für ln(10^5000·x) wäre das Quadrat zu groß, und gebraucht wird es nicht.
    const square = (): Term => power(u, TWO);
    const gaussian = product(TWO, power(PI, negate(HALF)));
    switch (name) {
        case 'abs':
            return quotient(u, call('abs', u));
        case 'acos':
            return negate(power(subtract(ONE, square()), negate(HALF)));
        case 'asin':
            return power(subtract(ONE, square()), negate(HALF));
        case 'atan':
            return reciprocal(sum(square(), ONE));
        case 'cos':
            return negate(call('sin', u));
        case 'cosh':
            return call('sinh', u);
        case 'ln':
            return reciprocal(u);
        case 'sin':
            return call('cos', u);
        case 'sinh':
            return call('cosh', u);
        case 'tan':
            return power(call('cos', u), integer(-2));
        case 'tanh':
            return power(call('cosh', u), integer(-2));
        case 'C':
            return call('cos', product(HALF, PI, square()));
        case 'Ci':
            return quotient(call('cos', u), u);
        case 'Ei':
            return quotient(exp(u), u);
        case 'S':
            return call('sin', product(HALF, PI, square()));
        case 'Si':
            return quotient(call('sin', u), u);
        case 'erf':
            return product(gaussian, exp(negate(square())));
        case 'erfi':
            return product(gaussian, exp(square()));
    }
}

/** Ableitung nach der Variablen, ohne Vereinfachen */
export function differentiate(term: Term): Term {
    if (term.isConstant) return ZERO;
    switch (term.type) {
        case 'variable':
            return ONE;
        case 'sum':
            return sum(...term.terms.map(differentiate));
        case 'product':
            return sum(
                ...term.factors.map((factor, index) =>
                    product(
                        differentiate(factor),
                        ...term.factors.filter((_, other) => other !== index),
                    ),
                ),
            );
        case 'power': {
            const { base, exponent } = term;
            if (exponent.isConstant) {
                return product(exponent, power(base, subtract(exponent, ONE)), differentiate(base));
            }
            const growth = product(differentiate(exponent), call('ln', base));
            if (base.isConstant) return product(term, growth);
            return product(
                term,
                sum(growth, product(exponent, differentiate(base), reciprocal(base))),
            );
        }
        case 'function':
            return product(outerDerivative(term.name, term.argument), differentiate(term.argument));
        case 'number':
        case 'constant':
            return ZERO;
    }
}

/** Vereinfachte Ableitung */
export function derivativeOf(term: Term): Term {
    return simplify(differentiate(term));
}

// --- Rechenweg -----------------------------------------------------------------------------------

/** (…)′ */
function prime(term: Term): Notation {
    return row(parentheses(writeTerm(term)), operator('′'));
}

const equation = (left: Notation, ...right: readonly Notation[]): Notation =>
    row(left, operator(' = '), ...right);

const times = (...parts: readonly Notation[]): Notation =>
    row(...parts.flatMap((part, index) => (index === 0 ? [part] : [operator('·'), part])));

/** Zähler und Nenner, falls der Term als Bruch mit Variable im Nenner geschrieben wird */
function splitQuotient(term: Term): readonly [numerator: Term, denominator: Term] | null {
    const isBelow = (factor: Term): boolean =>
        !factor.isConstant && isNegative(splitPower(factor)[1]) && !isExponential(factor);
    const below = factorsOf(term).filter(isBelow);
    if (below.length === 0) return null;
    const above = factorsOf(term).filter((factor) => !isBelow(factor));
    return [product(...above), reciprocal(product(...below))];
}

/** Sammelt die Schritte von außen nach innen; jede Teilableitung erscheint einmal. */
class Explanation {
    readonly steps: Step[] = [];
    readonly #seen = new Set<string>();

    #add(rule: string, term: Term, ...right: readonly Notation[]): void {
        this.steps.push({ rule, formula: equation(prime(term), ...right) });
    }

    explain(term: Term): void {
        if (term.isConstant || term.type === 'variable' || this.#seen.has(term.key)) return;
        this.#seen.add(term.key);

        // x³ − 2x geht gliedweise in einer Zeile; (x − 1)²·(x + 2)³ verlangt die Produktregel.
        if (term.type !== 'power' && isPolynomial(term) && isMultipliedOut(term)) {
            this.#add('Potenzregel', term, writeTerm(derivativeOf(term)));
            return;
        }
        const [constant, rest] = splitConstant(term);
        if (!isOne(constant)) {
            this.#add('Faktorregel', term, times(writeAsFactor(constant, true), prime(rest)));
            this.explain(rest);
            return;
        }
        switch (term.type) {
            case 'sum':
                this.#explainSum(term, term.terms);
                return;
            case 'product':
                this.#explainProduct(term);
                return;
            case 'power':
                // 1/ln(x) folgt der Reziprokenregel, 1/x² bleibt eine Potenz von x.
                if (term.base.type !== 'variable' && splitQuotient(term) !== null) {
                    this.#explainProduct(term);
                } else {
                    this.#explainPower(term, term.base, term.exponent);
                }
                return;
            case 'function':
                this.#explainChain(
                    term,
                    outerDerivative(term.name, term.argument),
                    term.argument,
                    'Grundableitung',
                );
                return;
            case 'number':
            case 'constant':
                return;
        }
    }

    #explainSum(term: Term, parts: readonly Term[]): void {
        const variable = parts.filter((part) => !part.isConstant);
        const right = variable.flatMap((part, index): Notation[] => {
            const isMinus = isNegative(part);
            const sign = isMinus ? (index === 0 ? '−' : ' − ') : index === 0 ? '' : ' + ';
            const derivative = prime(isMinus ? negate(part) : part);
            return sign === '' ? [derivative] : [operator(sign), derivative];
        });
        this.#add('Summenregel', term, ...right);
        for (const part of variable) this.explain(isNegative(part) ? negate(part) : part);
    }

    #explainProduct(term: Term): void {
        const fraction = splitQuotient(term);
        if (fraction !== null) {
            const [u, v] = fraction;
            if (isOne(u)) {
                this.#add('Reziprokenregel', term, operator('−'), {
                    type: 'fraction',
                    numerator: prime(v),
                    denominator: writeTerm(power(v, TWO)),
                });
            } else {
                this.#add('Quotientenregel', term, {
                    type: 'fraction',
                    numerator: row(
                        times(prime(u), writeAsFactor(v)),
                        operator(' − '),
                        times(writeAsFactor(u), prime(v)),
                    ),
                    denominator: superscript(parentheses(writeTerm(v)), writeTerm(TWO)),
                });
            }
            this.explain(u);
            this.explain(v);
            return;
        }
        const [first = ONE, ...others] = factorsOf(term);
        const rest = product(...others);
        this.#add(
            'Produktregel',
            term,
            times(prime(first), writeAsFactor(rest)),
            operator(' + '),
            times(writeAsFactor(first), prime(rest)),
        );
        this.explain(first);
        this.explain(rest);
    }

    #explainPower(term: Term, base: Term, exponent: Term): void {
        if (exponent.isConstant) {
            const lowered = power(base, subtract(exponent, ONE));
            const outer = product(exponent, lowered);
            // Das Produkt 2·(x² + 1) wäre schon ausmultipliziert, und n·uⁿ⁻¹ nicht zu erkennen.
            const written =
                lowered.type === 'sum'
                    ? times(writeAsFactor(exponent), writeAsFactor(lowered))
                    : writeAsFactor(outer);
            this.#explainChain(term, outer, base, 'Potenzregel', written);
            return;
        }
        if (base.isConstant) {
            this.#explainChain(
                term,
                product(term, call('ln', base)),
                exponent,
                isExponential(term) ? 'Grundableitung' : 'Exponentialregel',
            );
            return;
        }
        const inner = product(exponent, call('ln', base));
        this.#add('Logarithmisches Ableiten', term, times(writeTerm(term), prime(inner)));
        this.explain(inner);
    }

    /** Kettenregel, falls das Innere mehr ist als x */
    #explainChain(
        term: Term,
        outer: Term,
        inner: Term,
        basicRule: string,
        factor: Notation = writeAsFactor(outer),
    ): void {
        if (inner.type === 'variable') {
            this.#add(basicRule, term, writeTerm(outer));
            return;
        }
        this.#add('Kettenregel', term, times(factor, prime(inner)));
        this.explain(inner);
    }
}

/** Rechenweg der ersten Ableitung einschließlich der Zusammenfassung */
export function explainDerivative(term: Term): Step[] {
    const explanation = new Explanation();
    explanation.explain(term);
    const result = derivativeOf(term);
    const last = explanation.steps.at(-1);
    const summary = equation(prime(term), writeTerm(result));
    // Bei einer Zahl und bei x selbst ist das Ergebnis schon die Regel.
    if (last === undefined) {
        return [{ rule: term.isConstant ? 'Konstantenregel' : 'Potenzregel', formula: summary }];
    }
    if (
        explanation.steps.length === 1 &&
        JSON.stringify(last.formula) === JSON.stringify(summary)
    ) {
        return explanation.steps;
    }
    return [...explanation.steps, { rule: 'Zusammenfassen', formula: summary }];
}
