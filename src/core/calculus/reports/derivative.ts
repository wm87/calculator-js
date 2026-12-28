import { withBudget } from '../../budget.ts';
import { CalculatorError } from '../../errors.ts';
import { writeConditions } from '../conditions.ts';
import { derivativeOf, explainDerivative } from '../differentiate.ts';
import { operator, row, text, toText, writeTerm, type Notation } from '../notation.ts';
import { parseFunction, type Condition, type ParsedFunction } from '../parse.ts';
import { certainSign } from '../precise.ts';
import { readingCostOf } from '../simplify.ts';
import { isScattered, restrictionsOf, type Continuation, type Restrictions } from '../slope.ts';
import { subtract, ZERO, type Term } from '../term.ts';
import type { Value } from '../value.ts';
import {
    applied,
    DERIVATIVE_STEPS,
    describeScattered,
    domainFacts,
    equals,
    MAX_DERIVED_COST,
    PRIMES,
    requireDomain,
    WHERE_CONTINUED,
    withinReport,
    type CalculusReport,
    type DerivativeOrder,
    type Fact,
} from './report.ts';

/** Ableitungen bis zur dritten Ordnung */

/** f und seine Ableitungen bis zur angegebenen Ordnung */
export function differentiateRepeatedly(term: Term, order: number): readonly Term[] {
    const tooLarge = (): never => {
        throw new CalculatorError('overflow', 'Die Ableitung wird zu umfangreich');
    };
    return withBudget(
        DERIVATIVE_STEPS,
        () => {
            const derivatives = [term];
            for (let index = 0; index < order; index += 1) {
                const last = derivatives[index] ?? term;
                if (readingCostOf(last) > MAX_DERIVED_COST) tooLarge();
                derivatives.push(derivativeOf(last));
            }
            return derivatives;
        },
        tooLarge,
    );
}

/** Mehr einzelne Werte stünden im Weg; die Bedingung sagt dann dasselbe. */
const MAX_CONTINUED = 3;

/** Wo die Formel versagt, die Ableitung aber existiert: `f′(0) = 0 als Grenzwert` */
function continuedFacts(name: string, { condition, values, isPeriodic }: Continuation): Fact[] {
    const describe = (content: Notation): Fact => ({
        label: 'Stetig ergänzt',
        content: row(content, text(WHERE_CONTINUED)),
        tone: 'neutral',
    });
    if (!isPeriodic && values.length <= MAX_CONTINUED) {
        return values.map(({ point, value }) =>
            describe(equals(applied(name, point), writeTerm(value))),
        );
    }
    const [first] = values;
    if (first === undefined) return [];
    const place = equals(writeTerm(condition.term), writeTerm(ZERO));
    const isSame = values.every(({ value }) => certainSign(subtract(value, first.value)) === 0);
    return [
        describe(
            isSame
                ? row(equals(applied(name), writeTerm(first.value)), text(' für '), place)
                : row(applied(name), text(' existiert auch für '), place),
        ),
    ];
}

/** Wo es die Ableitung nicht gibt, obwohl f definiert ist, und wo nur ihre Formel versagt */
function restrictionFacts(name: string, { missing, open, continued }: Restrictions): Fact[] {
    const warn = (label: string, conditions: readonly Condition[]): Fact[] => {
        const content = writeConditions(conditions);
        return content === null ? [] : [{ label, content, tone: 'warning' }];
    };
    // Bei Si(Si(ln x)) versagt die Formel aus zwei Gründen an derselben Stelle.
    const values = new Map(
        continued
            .flatMap((part) => continuedFacts(name, part))
            .map((fact) => [toText(fact.content), fact]),
    );
    return [
        ...warn(`${name} zusätzlich nur für`, missing),
        ...warn(`Formel für ${name} gilt nur für`, open),
        ...values.values(),
    ];
}

export const reportDerivative = (
    source: string,
    order: DerivativeOrder,
    ans: Value | null,
): CalculusReport =>
    withinReport([source], ans, () => describeDerivative(parseFunction(source, ans), order));

function describeDerivative(parsed: ParsedFunction, order: DerivativeOrder): CalculusReport {
    const { term, conditions } = parsed;
    const domain = requireDomain(parsed);
    const name = `f${PRIMES[order]}`;
    if (isScattered(conditions, domain)) {
        return describeScattered(name, 'f ist nirgends differenzierbar', parsed, domain);
    }
    const derivatives = differentiateRepeatedly(term, order);
    const result = derivatives[order] ?? term;
    const steps = derivatives.slice(0, order).flatMap((derivative, index) =>
        explainDerivative(derivative).map((step) => ({
            ...step,
            rule: order === 1 ? step.rule : `f${PRIMES[index + 1] ?? ''}: ${step.rule}`,
        })),
    );
    return {
        title: name,
        result: equals(applied(name), writeTerm(result)),
        summary: row(operator(' = '), writeTerm(result)),
        facts: [
            { label: 'Funktion', content: equals(applied('f'), writeTerm(term)), tone: 'neutral' },
            ...domainFacts(conditions),
            ...restrictionFacts(name, restrictionsOf(derivatives, conditions)),
        ],
        steps,
        graph: {
            curves: [
                { label: 'f', term, conditions, role: 'main' },
                { label: name, term: result, conditions, role: 'secondary' },
            ],
            subject: { type: 'function', domain },
        },
        value: null,
    };
}
