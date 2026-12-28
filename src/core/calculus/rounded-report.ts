import { fromDecimal } from '../exact/rational.ts';
import type { Step } from './differentiate.ts';
import { isLong } from './long-numbers.ts';
import { operator, row, text, withDecimals, type Notation } from './notation.ts';
import type { CalculusReport, Fact } from './reports/report.ts';

/**
 * Berichte, in die ein gerundetes ANS eingeht. Gerechnet wird mit seinen sechzehn Ziffern, als wären
 * sie genau; gezeigt werden zwölf, und jede Gleichung, in der eine davon steht, trägt ein ≈.
 */

const LABEL = 'ANS ist gerundet';

/** Zeichen, neben denen kein ≈ mehr nötig ist */
const RELATIONS: ReadonlySet<string> = new Set([
    ' = ',
    ' ≈ ',
    '≈ ',
    '± ',
    ' ≠ ',
    ' < ',
    ' > ',
    ' ≤ ',
    ' ≥ ',
    ' ~ ',
    ' → ',
]);

const childrenOf = (notation: Notation): readonly Notation[] => {
    switch (notation.type) {
        case 'row':
            return notation.items;
        case 'fenced':
            return [notation.body];
        case 'fraction':
            return [notation.numerator, notation.denominator];
        case 'root':
            return [notation.radicand];
        case 'script':
            return [notation.base, notation.subscript, notation.superscript].filter(
                (part) => part !== undefined,
            );
        case 'integral':
            return [notation.from, notation.to].filter((part) => part !== undefined);
        default:
            return [];
    }
};

const isRounded = (notation: Notation): boolean =>
    (notation.type === 'number' && notation.isRounded === true) ||
    childrenOf(notation).some(isRounded);

const hasRelation = (notation: Notation): boolean =>
    (notation.type === 'operator' && RELATIONS.has(notation.symbol)) ||
    childrenOf(notation).some(hasRelation);

const isWord = (notation: Notation | undefined): boolean =>
    notation?.type === 'text' && /\p{L}/u.test(notation.text);

/** Worte wie „divergent“ hinter einem Gleichheitszeichen sind kein gerundeter Wert. */
const isWording = (notation: Notation | undefined): boolean =>
    isWord(notation) || (notation?.type === 'row' && notation.items.some(isWord));

/**
 * Schreibt ≈ statt =, wo eine gerundete Zahl steht. Hat ANS selbst nur wenige Ziffern wie 0,5, sieht
 * man den Zahlen ihre Herkunft nicht an; dann gilt keine Gleichung als exakt.
 */
function approximate(notation: Notation, isEverywhere: boolean): Notation {
    if (notation.type !== 'row') return notation;
    const { items } = notation;
    const isAffected = isEverywhere || isRounded(notation);
    return row(
        ...items.map((item, index) => {
            const isEquality = item.type === 'operator' && item.symbol === ' = ';
            if (!isEquality) return approximate(item, isEverywhere);
            return isAffected && !isWording(items[index + 1]) ? operator(' ≈ ') : item;
        }),
    );
}

/** Führt die Rechnung mit einem gerundeten ANS aus und weist in jeder Angabe darauf hin. */
export function withRoundedAns(ans: number, compute: () => CalculusReport): CalculusReport {
    const report = withDecimals(compute);
    const isShort = !isLong(fromDecimal(ans));
    const mark = (notation: Notation): Notation => approximate(notation, isShort);
    const markFact = (fact: Fact): Fact => {
        const content = mark(fact.content);
        // Einem kurzen ANS sieht man die Rundung nicht an, dann gilt sie für jeden Wert ohne Worte.
        const isAffected = isShort ? !isWording(content) : isRounded(content);
        const isBare = isAffected && !hasRelation(content);
        return { ...fact, content: isBare ? row(operator('≈ '), content) : content };
    };
    const markStep = (step: Step): Step => ({ ...step, formula: mark(step.formula) });
    const note = text(`gerechnet mit ${String(ans).replace('-', '−')}`);
    const { value, steps } = report;
    return {
        ...report,
        result: mark(report.result),
        summary: mark(report.summary),
        facts: [...report.facts.map(markFact), { label: LABEL, content: note, tone: 'warning' }],
        steps:
            steps.length === 0 ? steps : [{ rule: LABEL, formula: note }, ...steps.map(markStep)],
        value: value === null ? null : { ...value, exact: null },
    };
}
