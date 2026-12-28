import { isProvablyZero, provenSign } from '../calculus/identity.ts';
import type { Condition } from '../calculus/parse.ts';
import { certainSign, preciseValue } from '../calculus/precise.ts';
import { confirmZero } from '../calculus/probe.ts';
import { simplify } from '../calculus/simplify.ts';
import { isZero, quotient, subtract, type Term } from '../calculus/term.ts';
import { isWaveIdentity } from '../calculus/trigonometric.ts';
import { provenSignAt, type Value } from '../calculus/value.ts';
import type { Zero } from '../calculus/zero.ts';
import { CalculatorError } from '../errors.ts';
import type { Expression } from '../expression/parser.ts';
import { evaluateExactly, type Environment } from './exact.ts';
import { NotExact } from './formula.ts';
import { dropHiddenZeros, translatorOf, type Raise, type Translator } from './translate.ts';

/** Eine Gleichung, ihre Übersetzung in einen Term und die Probe mit einer gefundenen Lösung */
export interface Equation {
    readonly type: 'equation';
    readonly unknown: string;
    readonly left: Expression;
    readonly right: Expression;
}
/** Größerer Abstand beider Seiten widerlegt eine Lösung; mancher Wert hat nur sechs sichere Ziffern. */
const SAME_SIDE = 2e-5;

// --- Übersetzen ----------------------------------------------------------------------------------

export interface Translation extends Translator {
    readonly difference: Term;
    readonly term: Term;
}

/**
 * Linke minus rechte Seite; `undefined`, wenn eine Seite nirgends definiert ist, und `null`, wenn sie
 * keinen Term hat
 */
export function translateBoth(
    { unknown, left, right }: Equation,
    environment: Environment,
    raise?: Raise,
): Translation | null | undefined {
    const translator = translatorOf(unknown, environment, raise);
    try {
        const difference = subtract(translator.translate(left), translator.translate(right));
        return { ...translator, difference, term: dropHiddenZeros(simplify(difference)) };
    } catch (error) {
        if (error instanceof NotExact) return null;
        if (error instanceof CalculatorError && error.code === 'domain') return undefined;
        throw error;
    }
}

/** Ob die Gleichung gilt, wo immer beide Seiten definiert sind */
export const isIdentity = (term: Term): boolean =>
    isZero(term) || isProvablyZero(term) || isWaveIdentity(term);

// --- Probe ---------------------------------------------------------------------------------------

/** `null`, wo die Seite nicht definiert ist, `unknown`, wo sie sich nicht ausrechnen lässt */
export type Side = Value | 'unknown' | null;

export function sideAt(
    side: Expression,
    unknown: string,
    x: Value,
    environment: Environment,
): Side {
    const variables = new Map(environment.variables).set(unknown, x);
    try {
        return evaluateExactly(side, { ...environment, variables });
    } catch (error) {
        if (!(error instanceof CalculatorError)) throw error;
        return error.code === 'domain' ? null : 'unknown';
    }
}

/**
 * Einsetzen einer exakten Lösung; `null`, wenn sich eine Seite nicht ausrechnen lässt. Dass beide
 * Seiten in allen berechneten Stellen übereinstimmen, beweist noch nichts.
 */
function agreeExactly(left: Side, right: Side, signOf: SignOf): boolean | null {
    if (left === null || right === null) return false;
    if (left === 'unknown' || right === 'unknown') return null;
    if (left.exact !== null && right.exact !== null) {
        const sign = signOf(subtract(left.exact, right.exact));
        if (sign !== null) return sign === 0;
    }
    const [a, b] = [left.value, right.value];
    if (Number.isFinite(a) && Number.isFinite(b)) {
        const size = Math.max(1, Math.abs(a), Math.abs(b));
        return Math.abs(a - b) > SAME_SIDE * size ? false : null;
    }
    // Zahlen jenseits der Gleitkommazahlen vergleicht ihr Quotient.
    if (a !== b || left.exact === null || right.exact === null) return false;
    const ratio = preciseValue(quotient(left.exact, right.exact)).value;
    return Math.abs(ratio - 1) > SAME_SIDE ? false : null;
}

export interface Problem {
    readonly equation: Equation;
    readonly environment: Environment;
    /** Linke minus rechte Seite, vereinfacht und mit der Unbekannten x */
    readonly term: Term;
    /** Definitionsbereich beider Seiten */
    readonly conditions: readonly Condition[];
    readonly gaps: readonly Gap[];
}

/** Lücke, die erst beim Übersetzen entstanden ist; dort kann die Gleichung trotzdem gelten. */
export interface Gap {
    /** Term, der in der Lücke null ist */
    readonly inside: Term;
    /**
     * Was von der Gleichung bleibt, wenn dort auch die ganze Wurzel null ist; `null`, wenn es sich
     * nicht ausrechnen lässt
     */
    readonly remainder: Term | null;
}

/** Ob die Gleichung in einer Lücke gilt; `null`, wenn x keine ist oder es offen bleibt */
function agreesInGap(gaps: readonly Gap[], x: Term): boolean | null {
    const gap = gaps.find(({ inside }) => provenSignAt(inside, x) === 0);
    if (gap === undefined || gap.remainder === null) return null;
    const sign = provenSignAt(gap.remainder, x);
    return sign == null ? null : sign === 0;
}

/** Bestätigte Stelle, `false`, wo bewiesen keine Lösung ist, und `null`, wo es offen bleibt */
export type Verdict = Zero | false | null;

export const confirmedOf = (verdicts: readonly Verdict[]): Zero[] =>
    verdicts.flatMap((verdict) => (verdict === null || verdict === false ? [] : [verdict]));

type SignOf = (term: Term) => -1 | 0 | 1 | null;
const quickSign: SignOf = (term) => certainSign(term, 'quick');

/** Ob x die eingegebene Gleichung exakt erfüllt; `null`, wenn sich das nicht ausrechnen lässt */
export function agreesAt(
    { unknown, left, right }: Equation,
    environment: Environment,
    x: Value,
    signOf: SignOf = provenSign,
): boolean | null {
    const [a, b] = [left, right].map((side) => sideAt(side, unknown, x, environment));
    return agreeExactly(a ?? null, b ?? null, signOf);
}

/**
 * Macht die Probe an der eingegebenen Gleichung und gibt die bestätigte Stelle zurück; `false` heißt
 * bewiesen keine Lösung, `null` offen. Dass beide Seiten dort ungefähr gleich sind, genügt nicht:
 * sin x und 1 + eˣ kommen sich beliebig nah und sind doch nirgends gleich.
 */
export function confirm(problem: Problem, x: Zero): Verdict {
    const { equation, environment, term, conditions, gaps } = problem;
    if (x.exact === null) return confirmZero(term, conditions, x);
    // Der Vorzeichenwechsel daneben ist meist schneller zu sehen, als sich die Gleichheit beweist.
    const isEqual = agreesAt(equation, environment, x, quickSign);
    const verdict = isEqual === null ? confirmZero(term, conditions, x) : isEqual && x;
    if (verdict !== null) return verdict;
    return (agreesAt(equation, environment, x) ?? agreesInGap(gaps, x.exact)) && x;
}
