import { normalizeConditions, writeConditions } from '../calculus/conditions.ts';
import { row, symbol, text, writeTerm, type Notation } from '../calculus/notation.ts';
import type { Condition } from '../calculus/parse.ts';
import {
    call,
    isInteger,
    isNonNegative,
    isPositiveConstant,
    ONE,
    power,
    subtract,
    sum,
    TWO,
    type Term,
} from '../calculus/term.ts';
import type { AngleUnit } from '../expression/evaluator.ts';
import { partsOf, type Expression } from '../expression/parser.ts';
import { inUnit } from './angles.ts';
import { hasKnownSign, isKnownWholeOrNot, revealWhole, toRadianTerm } from './exact.ts';
import type { Solution } from './solve.ts';

/**
 * Bedingungen, die eine eingegebene Gleichung an ihre Unbekannte stellt. Sie werden am Ausdruck
 * abgelesen, denn nach dem Vereinfachen sind sie nicht mehr sichtbar: x/x = 1 gilt nur für x ≠ 0.
 */

/** Bedingungen an die Basis einer Potenz mit der Unbekannten im Exponenten */
export type OpenPowerRule = (part: Expression, base: Term, exponent: Term) => readonly Condition[];

/** Für u ≤ 0 hat uᵛ nur an einzelnen Stellen einen Wert; die sucht `bases.ts` für sich. */
const requirePositive: OpenPowerRule = (_, base) => [{ kind: 'positive', term: base }];

function conditionsOfPower(base: Term, exponent: Term): Condition[] {
    const isRising = isPositiveConstant(exponent);
    if (isInteger(exponent)) return isRising ? [] : [{ kind: 'nonzero', term: base }];
    return [{ kind: isRising ? 'nonnegative' : 'positive', term: base }];
}

function conditionsOfCall(
    { name, values }: Extract<Expression, { readonly type: 'call' }>,
    convert: (part: Expression) => Term,
    unit: AngleUnit,
): Condition[] {
    const [value, base] = values.map(convert);
    if (value === undefined) return [];
    const angle = toRadianTerm(value, unit);
    switch (name) {
        case 'tan':
        case 'sec':
            return [{ kind: 'nonzero', term: call('cos', angle) }];
        case 'cot':
        case 'csc':
            return [{ kind: 'nonzero', term: call('sin', angle) }];
        case 'asin':
        case 'acos':
            return [{ kind: 'unit', term: value }];
        case '√':
            return [{ kind: 'nonnegative', term: value }];
        case 'Ci':
        case 'ln':
            return [{ kind: 'positive', term: value }];
        case 'Ei':
            return [{ kind: 'nonzero', term: value }];
        case 'log':
            return [
                { kind: 'positive', term: value },
                ...(base === undefined
                    ? []
                    : [
                          { kind: 'positive' as const, term: base },
                          { kind: 'nonzero' as const, term: subtract(base, ONE) },
                      ]),
            ];
        case 'acosh':
            return [{ kind: 'nonnegative', term: subtract(value, ONE) }];
        case 'atanh':
            return [{ kind: 'positive', term: subtract(ONE, power(value, TWO)) }];
        default:
            return [];
    }
}

/** Eine Bedingung an eine feste Zahl ist erledigt, außer ihr Vorzeichen bleibt offen. */
const isOpen = ({ kind, term }: Condition): boolean =>
    !(kind === 'unit' ? [subtract(ONE, term), sum(ONE, term)] : [term]).every(hasKnownSign);

/** Vereinfachte Bedingungen beider Seiten; `convert` setzt für die Unbekannte x ein. */
export function domainOf(
    sides: readonly Expression[],
    convert: (part: Expression) => Term,
    unit: AngleUnit,
    ruleFor: OpenPowerRule = requirePositive,
): Condition[] {
    const conditions = sides.flatMap(partsOf).flatMap((part): readonly Condition[] => {
        if (part.type === 'call') return conditionsOfCall(part, convert, unit);
        if (part.type !== 'binary') return [];
        const { operator, left, right } = part;
        if (operator === '÷') return [{ kind: 'nonzero', term: convert(right) }];
        if (operator !== '^') return [];
        const [base, exponent] = [convert(left), convert(right)];
        // lg 2 + lg 5 + 4 ist 5, und x⁵ hat auch für x < 0 einen Wert.
        if (exponent.isConstant) return conditionsOfPower(base, revealWhole(exponent));
        return ruleFor(part, base, exponent);
    });
    return [
        ...normalizeConditions(conditions.filter(({ term }) => !term.isConstant)),
        ...conditions.filter((condition) => condition.term.isConstant && isOpen(condition)),
    ];
}

/**
 * Ob von jedem festen Exponenten feststeht, ob er ganz ist. Sonst hat die Potenz vielleicht auch für
 * negative Basen einen Wert, und dort sucht niemand: x^(ln(cosh 1 + sinh 1)) = −2 gilt für −2.
 */
export const knowsExponents = (
    sides: readonly Expression[],
    convert: (part: Expression) => Term,
): boolean =>
    sides.flatMap(partsOf).every((part) => {
        if (part.type !== 'binary' || part.operator !== '^') return true;
        const [base, exponent] = [convert(part.left), convert(part.right)];
        if (base.isConstant || !exponent.isConstant || isNonNegative(base)) return true;
        return isKnownWholeOrNot(exponent);
    });

/** Benennt die Unbekannte x der Computeralgebra um. */
function rename(notation: Notation, name: string): Notation {
    switch (notation.type) {
        case 'symbol':
            return notation.name === 'x' ? symbol(name) : notation;
        case 'row':
            return row(...notation.items.map((item) => rename(item, name)));
        case 'fenced':
            return { ...notation, body: rename(notation.body, name) };
        case 'fraction':
            return {
                ...notation,
                numerator: rename(notation.numerator, name),
                denominator: rename(notation.denominator, name),
            };
        case 'root':
            return { ...notation, radicand: rename(notation.radicand, name) };
        case 'script': {
            const { base, superscript, subscript } = notation;
            return {
                ...notation,
                base: rename(base, name),
                superscript: superscript === undefined ? undefined : rename(superscript, name),
                subscript: subscript === undefined ? undefined : rename(subscript, name),
            };
        }
        default:
            return notation;
    }
}

/**
 * Schreibt Bedingungen mit dem Namen der Unbekannten und im eingestellten Winkelmaß: In DEG heißt es
 * cos(x) ≠ 0 und nicht cos(π·x/180) ≠ 0.
 */
function writeDomain({ unknown, conditions }: Solution, unit: AngleUnit): Notation | null {
    const written = writeConditions(conditions, (term) => writeTerm(inUnit(term, unit)));
    return written === null ? null : rename(written, unknown);
}

const remarkOnRest = ({ hasMore }: Solution): string =>
    hasMore
        ? 'weitere Lösungen liegen weiter außen'
        : 'numerisch gesucht, weitere Lösungen sind möglich';

/**
 * Zusätze zu einer Liste von Lösungen: für welche Vielfachen der Periode sie gilt und ob ihre
 * Vollständigkeit bewiesen ist
 */
export function remarksOn(solution: Solution, unit: AngleUnit): Notation[] {
    if (solution.values.length === 0) return [];
    const domain = solution.period === null ? null : writeDomain(solution, unit);
    return [
        ...(domain === null ? [] : [row(text('nur für '), domain)]),
        ...(solution.isComplete ? [] : [text(remarkOnRest(solution))]),
    ];
}

/**
 * Antwort auf eine Gleichung ohne einzelne Lösungen; `everything` ist „jede Zahl“ oder „jeden
 * Winkel“ und gilt nur ohne Einschränkung des Definitionsbereichs.
 */
export function describeOutcome(solution: Solution, unit: AngleUnit, everything: string): Notation {
    const { unknown, isIdentity, isComplete, conditions } = solution;
    if (!isIdentity) {
        return text(
            isComplete ? 'keine reelle Lösung' : 'keine Lösung gefunden (numerisch gesucht)',
        );
    }
    if (conditions.length === 0) return text(`gilt für ${everything}`);
    const domain = writeDomain(solution, unit);
    if (!isComplete && domain !== null) {
        const rest = text(', weitere Lösungen sind möglich');
        return row(text('gilt für alle '), symbol(unknown), text(' mit '), domain, rest);
    }
    return row(
        text('gilt für alle '),
        symbol(unknown),
        text(', für die beide Seiten definiert sind'),
        ...(domain === null
            ? []
            : [text(solution.hasFurtherPlaces === true ? ', darunter alle mit ' : ': '), domain]),
    );
}
