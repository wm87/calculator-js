import { affordable, withBudget } from '../budget.ts';
import { provenSign } from '../calculus/identity.ts';
import type { Condition } from '../calculus/parse.ts';
import { hasPeriod } from '../calculus/period.ts';
import { certainSign, preciseDecimal } from '../calculus/precise.ts';
import { subtract } from '../calculus/term.ts';
import { storedTerm, type Value } from '../calculus/value.ts';
import { mergeZeros, type Zero } from '../calculus/zero.ts';
import { CalculatorError, inputError, syntaxError } from '../errors.ts';
import { unknownFunction } from '../expression/evaluator.ts';
import {
    parseExpression,
    partsOf,
    unknownFunctionIn,
    variablesOf,
    type Expression,
} from '../expression/parser.ts';
import {
    agreeAtZeroBase,
    agreeInCase,
    positiveVariantOf,
    sampleCases,
    solveAtZeroBase,
    variantOf,
    type Family,
    type Variant,
} from './bases.ts';
import { casesOf, isPositiveCase, type CaseList } from './cases.ts';
import { domainOf, knowsExponents } from './domain.ts';
import { confirmedOf, sideAt, translateBoth, type Equation, type Verdict } from './equation.ts';
import type { Environment } from './exact.ts';
import { isImpossible } from './families.ts';
import { NotExact } from './formula.ts';
import {
    findOrExplain,
    gapsOf,
    limitTo,
    NOTHING_FOUND,
    tooMany,
    withoutNonzeroFactors,
} from './search.ts';

export interface Assignment {
    readonly type: 'assignment';
    readonly name: string;
    readonly expression: Expression;
}
export interface Calculation {
    readonly type: 'calculation';
    readonly expression: Expression;
}
export type { Equation };
export type Statement = Assignment | Calculation | Equation;

export interface Solution {
    readonly unknown: string;
    readonly values: readonly Value[];
    /** Bewiesene Periode: Zu jeder Lösung gehören alle um Vielfache davon verschobenen. */
    readonly period: Value | null;
    /**
     * Die Gleichung gilt für jede Zahl, die alle Bedingungen erfüllt, und, wenn die Lösung vollständig
     * ist, für jede, für die beide Seiten definiert sind.
     */
    readonly isIdentity: boolean;
    /** Es ist bewiesen, dass es keine weiteren Lösungen gibt. */
    readonly isComplete: boolean;
    /** Es ist bewiesen, dass weiter außen noch andere liegen und dazwischen keine fehlt. */
    readonly hasMore: boolean;
    /**
     * Was eine Identität von der Unbekannten x verlangt oder welche Vielfachen der Periode zählen;
     * leer, wenn es keine Einschränkung gibt
     */
    readonly conditions: readonly Condition[];
    /**
     * Eine Identität gilt auch an Stellen außerhalb der Bedingungen, wo beide Seiten einen Wert
     * haben: x^x für x > 0 und dazu für −1, −2, …
     */
    readonly hasFurtherPlaces?: boolean;
}

/** Schritte für eine Gleichung, schlimmstenfalls rund eine Sekunde */
const BUDGET = 1_500_000;
/** Schritte für die Probe einer einzelnen Lösung und ihr Anteil am Rest */
const PROBE_BUDGET = 100_000;
const PROBE_SHARE = 0.5;
/** Anteil am Rest für die Fälle, in denen eine Basis null oder negativ ist */
const BASES_SHARE = 0.8;
/** Mehr einzelne Stellen, an denen beide Seiten gleich sind, gehören zu unendlich vielen. */
const MAX_LISTED = 5;
/** So viele Ziffern muss eine Lösung jenseits der Gleitkommazahlen haben, um lesbar zu sein. */
const WRITTEN_DIGITS = 15;

const notSolvable = (): CalculatorError =>
    inputError('Diese Gleichung lässt sich hier nicht auflösen');
const tooLarge = (): CalculatorError => new CalculatorError('overflow', 'Lösung zu groß');

/**
 * Unterscheidet Rechnung, Zuweisung und Gleichung: `r = 2.5` speichert, `x² = 5x − 6` wird nach x
 * aufgelöst.
 */
export function parseStatement(source: string, known: ReadonlySet<string>): Statement {
    const sides = source.split('=');
    const [first = '', second = ''] = sides;
    if (sides.length === 1) return { type: 'calculation', expression: parseExpression(source) };
    if (sides.length > 2) throw syntaxError('Nur ein Gleichheitszeichen erlaubt');
    const [left, right] = [parseExpression(first), parseExpression(second)];
    const names = variablesOf(right);
    if (
        left.type === 'variable' &&
        !names.includes(left.name) &&
        names.every((n) => known.has(n))
    ) {
        return { type: 'assignment', name: left.name, expression: right };
    }
    const all = [...new Set([...variablesOf(left), ...names])];
    // x ist die Unbekannte, auch wenn darin noch ein Wert gespeichert ist.
    const open = all.filter((name) => !known.has(name));
    const isAboutX = all.includes('x') && open.every((name) => name === 'x');
    const [candidate] = open.length > 0 ? open : all.length === 1 ? all : [];
    const unknown = isAboutX ? 'x' : candidate;
    if (unknown === undefined) throw inputError('Die Gleichung enthält keine Unbekannte wie x');
    if (open.length > 1) {
        const usable = new Set([...known, 'x']);
        const word = unknownFunctionIn(left, usable) ?? unknownFunctionIn(right, usable);
        if (word !== null) {
            const unknowns = open.join(', ');
            throw unknownFunction(word, `. Für ein Produkt zu viele Unbekannte: ${unknowns}`);
        }
        throw inputError(`Nur eine Unbekannte möglich, hier sind es ${open.join(' und ')}`);
    }
    return { type: 'equation', unknown, left, right };
}

// --- Gerundete Werte -----------------------------------------------------------------------------

/** Mit ihren Stellen als Bruch lässt sich exakt weiterrechnen; für die Lösung sind sie die Seite. */
function takeAsStored({ angleUnit, ans, variables }: Environment): Environment {
    const store = (value: Value): Value => ({ value: value.value, exact: storedTerm(value) });
    return {
        angleUnit,
        ans: ans === null ? null : store(ans),
        variables: new Map([...variables].map(([name, value]) => [name, store(value)])),
    };
}

/** Ob in der Gleichung ein Ans oder ein gespeicherter Wert steht, der nur gerundet bekannt ist */
const usesRounded = ({ unknown, left, right }: Equation, environment: Environment): boolean =>
    [left, right].flatMap(partsOf).some((part) => {
        if (part.type === 'ans') return environment.ans?.exact === null;
        const isKnown = part.type === 'variable' && part.name !== unknown;
        return isKnown && environment.variables.get(part.name)?.exact === null;
    });

/** Dieselben Werte, die gerundeten etwas verschoben */
function shiftRounded({ angleUnit, ans, variables }: Environment): Environment {
    const shift = (value: Value, index: number): Value =>
        value.exact === null
            ? { value: value.value * (1 + 1 / (1000 + index)) + 1e-9, exact: null }
            : value;
    return takeAsStored({
        angleUnit,
        ans: ans === null ? null : shift(ans, 0),
        variables: new Map(
            [...variables].map(([name, value], index) => [name, shift(value, index + 1)]),
        ),
    });
}

/**
 * Lösungen zu gerundeten Werten sind selbst gerundet. Nur was auch mit etwas anderen Werten stimmt,
 * hängt nicht von ihnen ab und bleibt exakt, etwa 0 bei x² = Ans·x und die Periode bei sin(x) = Ans.
 */
function roundSolution(equation: Equation, environment: Environment, solution: Solution): Solution {
    const shifted = shiftRounded(environment);
    const { unknown, left, right } = equation;
    const isProven = (check: () => boolean): boolean => {
        try {
            return withBudget(PROBE_BUDGET, check, () => false);
        } catch (error) {
            // Mit den verschobenen Werten kann die Gleichung auch sinnlos sein, etwa bei Ans!.
            if (error instanceof CalculatorError) return false;
            throw error;
        }
    };
    const isIndependent = (x: Value): boolean => {
        const [a, b] = [left, right].map((side) => sideAt(side, unknown, x, shifted));
        if (a == null || b == null || a === 'unknown' || b === 'unknown') return false;
        if (a.exact === null || b.exact === null) return false;
        return certainSign(subtract(a.exact, b.exact)) === 0;
    };
    const isPeriod = ({ exact }: Value): boolean => {
        const term = exact === null ? undefined : translateBoth(equation, shifted)?.term;
        if (exact === null || term === undefined) return false;
        return hasPeriod(withoutNonzeroFactors(term), exact);
    };
    const round = (value: Value, isExact: boolean): Value => {
        if (isExact) return value;
        if (!Number.isFinite(value.value)) throw tooLarge();
        return { value: value.value, exact: null };
    };
    const { values, period } = solution;
    return {
        ...solution,
        values: values.map((x) =>
            round(
                x,
                isProven(() => isIndependent(x)),
            ),
        ),
        period:
            period === null
                ? null
                : round(
                      period,
                      isProven(() => isPeriod(period)),
                  ),
    };
}

// --- Lösen ---------------------------------------------------------------------------------------

/**
 * Löst eine Gleichung über den reellen Zahlen und macht mit jeder Lösung die Probe. Ob die Lösungen
 * vollständig sind, gilt bei gerundeten Werten für die Zahl, die gespeichert ist.
 */
export function solve(equation: Equation, environment: Environment): Solution {
    const solution = withBudget(
        BUDGET,
        () => solveWithin(equation, takeAsStored(environment)),
        () => nothing(equation.unknown, false),
    );
    return usesRounded(equation, environment)
        ? roundSolution(equation, environment, solution)
        : solution;
}

const nothing = (unknown: string, isComplete: boolean): Solution => ({
    unknown,
    values: [],
    period: null,
    isIdentity: false,
    isComplete,
    hasMore: false,
    conditions: [],
});

function solveWithin(equation: Equation, environment: Environment): Solution {
    const list = findCases(equation, environment);
    // Mit einer Zahl wie −2 als Basis gibt es keinen Fall, in dem alle Basen positiv sind.
    const positive = list.cases.find(isPositiveCase);
    const { settled, ...main }: Part =
        positive === undefined
            ? nothing(equation.unknown, true)
            : solveVariant(equation, environment, positiveVariantOf(positive));
    // Um eine Lücke wie bei sin(1/x) häufen sie sich, und die innersten gibt es nicht.
    if (settled !== undefined && main.values.length === 0) throw tooMany();
    if (list.bases.length === 0 && list.cases.every(isPositiveCase)) return main;
    return withBudget(
        affordable(BUDGET, BASES_SHARE),
        () =>
            main.isIdentity
                ? compareOtherBases(equation, environment, list, main)
                : addOtherBases(equation, environment, list, main),
        () => ({ ...main, isComplete: false, hasMore: false }),
    );
}

function findCases(equation: Equation, environment: Environment): CaseList {
    try {
        return casesOf(equation, environment);
    } catch (error) {
        if (error instanceof NotExact) throw notSolvable();
        // Dieselbe Meldung bekommt auch, wer die Seite ausrechnen lässt.
        if (error instanceof CalculatorError && error.code === 'domain') throw notSolvable();
        throw error;
    }
}

/** Ergänzt die Lösungen, an denen die Basis einer Potenz mit offenem Exponenten null oder negativ ist. */
function addOtherBases(
    equation: Equation,
    environment: Environment,
    { cases, bases, isExhaustive }: CaseList,
    main: Solution,
): Solution {
    const others = cases.filter((each) => !isPositiveCase(each));
    return joinFamilies(main, [
        ...bases.map((open) => solveAtZeroBase(equation, environment, open)),
        ...others.map((each) => solveCase(equation, environment, variantOf(each))),
        ...(isExhaustive ? [] : [sampleCases(others, equation, environment)]),
    ]);
}

/**
 * Prüft eine Identität, die für positive Basen bewiesen ist, auch an den übrigen Stellen: Für
 * x^x·x = x^(x + 1) gilt sie bei −1, −2, … ebenso, √(x^(2x)) = x^x ist dagegen bei −1 falsch.
 */
function compareOtherBases(
    equation: Equation,
    environment: Environment,
    { cases, bases, isExhaustive }: CaseList,
    main: Solution,
): Solution {
    const agreements = [
        ...bases.map((open) => agreeAtZeroBase(equation, environment, open)),
        ...cases
            .filter((each) => !isPositiveCase(each))
            .map((each) => agreeInCase(equation, environment, each)),
    ];
    return {
        ...main,
        isComplete:
            main.isComplete && isExhaustive && agreements.every(({ isEverywhere }) => isEverywhere),
        hasFurtherPlaces: agreements.some(({ hasPlaces }) => hasPlaces),
    };
}

/** Lösungen in einem der übrigen Fälle; was sich darin nicht klären lässt, bleibt offen. */
function solveCase(equation: Equation, environment: Environment, variant: Variant): Family {
    let solution: Part;
    try {
        solution = solveVariant(equation, environment, variant);
    } catch (error) {
        // Auch „zu viele“ gilt nur für die umgeschriebene Gleichung.
        if (error instanceof CalculatorError) return NOTHING_FOUND;
        throw error;
    }
    if (!solution.isIdentity) return solution;
    const family = variant.settle(equation, environment);
    if (!family.isComplete && family.values.length > MAX_LISTED) throw tooMany();
    return family;
}

/** Vereinigt die Lösungen aller Fälle; verschiedene Perioden lassen sich nicht zusammen angeben. */
function joinFamilies(main: Solution, others: readonly Family[]): Solution {
    const added = others.filter(({ values }) => values.length > 0);
    const isSettled = others.every(({ isComplete }) => isComplete);
    if (added.length === 0) {
        // Zwischen den gezeigten fehlt keine, wenn auch die anderen Fälle so weit geklärt sind.
        const isClear = others.every(
            ({ isComplete, settled }) =>
                isComplete ||
                (settled !== undefined &&
                    main.values.every(({ value }) => value >= settled.from && value <= settled.to)),
        );
        return {
            ...main,
            isComplete: main.isComplete && isSettled,
            hasMore: main.hasMore && isClear,
        };
    }
    const filled: Family[] = main.values.length > 0 ? [main, ...added] : added;
    const periods = new Set(filled.map(({ period }) => period?.exact?.key ?? null));
    const [first = main] = filled;
    if (periods.size > 1)
        return {
            ...main,
            values: first.values,
            period: first.period,
            isComplete: false,
            hasMore: false,
        };
    const { zeros, merged } = mergeZeros(filled.flatMap(({ values }) => values));
    return {
        ...main,
        values: zeros.map(({ value, exact }) => ({ value, exact })),
        period: first.period,
        isComplete: main.isComplete && isSettled && merged.length === 0,
        hasMore: false,
    };
}

/**
 * Macht an jeder Stelle die Probe. Reicht das Budget dafür nicht, zählt die Stelle nicht, und die
 * Liste bleibt offen. Darum kommen die innersten zuerst dran: Unter Hunderten von Stellen bis
 * −1048497 ginge sonst gerade x = −2 verloren.
 */
function probeFromWithin(
    values: readonly Zero[],
    confirm: (x: Zero) => Verdict,
    center = 0,
): Verdict[] {
    const distances = values.map(({ value }) => Math.abs(value - center));
    const order = [...values.keys()].sort(
        (a, b) => (distances[a] ?? 0) - (distances[b] ?? 0) || a - b,
    );
    const verdicts = values.map((): Verdict => null);
    for (const index of order) {
        const x = values[index];
        if (x === undefined) continue;
        verdicts[index] = withBudget(
            affordable(PROBE_BUDGET, PROBE_SHARE),
            () => confirm(x),
            () => null,
        );
    }
    return verdicts;
}

/** Lösungen eines Falls; `settled` fehlt, wenn es alle sind oder über den Rest nichts bekannt ist. */
type Part = Solution & Pick<Family, 'settled'>;

/** Löst die Gleichung in einem Fall; ohne Potenzen mit der Unbekannten im Exponenten gibt es nur einen. */
function solveVariant(
    equation: Equation,
    environment: Environment,
    variant: Omit<Variant, 'settle'>,
): Part {
    const { unknown, left, right } = equation;
    const translation = translateBoth(equation, environment, variant.raise);
    if (!translation) throw notSolvable();
    const { translate, hiddenRoots, difference, term } = translation;
    const conditions = domainOf([left, right], translate, environment.angleUnit, variant.rule);
    const isKnown = knowsExponents([left, right], translate);
    if (variant.rule !== undefined && isImpossible(conditions)) return nothing(unknown, isKnown);
    if (variant.isIdentity(term)) {
        return { ...nothing(unknown, isKnown), isIdentity: true, conditions };
    }
    if (term.isConstant) return nothing(unknown, provenSign(term) !== null);
    const gaps = gapsOf(difference, hiddenRoots());
    const findings = findOrExplain({ term, conditions, gaps });
    const { values, conditions: beyond, center } = findings;
    const others = findings.isComplete
        ? []
        : variant.settleOpen(equation, environment, findings.open);
    const problem = { equation, environment, term, conditions, gaps };
    const verdicts = probeFromWithin(values, (x) => variant.confirm(problem, x), center);
    const solutions = [...confirmedOf(verdicts), ...(others ?? [])];
    // An sinh(10⁵) scheitert schon die Probe. Bleibt sonst nichts, erklärt das die leere Antwort.
    const untested = values.filter((x, index) => x.exact !== null && verdicts[index] === null);
    const isTooLarge = ({ value, exact }: Value): boolean =>
        !Number.isFinite(value) &&
        (exact === null || preciseDecimal(exact, WRITTEN_DIGITS) === null);
    if ((solutions.length > 0 ? solutions : untested).some(isTooLarge)) throw tooLarge();
    const { zeros: distinct, merged } = mergeZeros(solutions);
    const shown = center === undefined ? distinct : limitTo(center, distinct);
    // An den verschobenen Stellen kann ein Exponent ganz sein, der es hier nicht ist.
    const isPeriodic =
        findings.period === null ||
        (findings.period.exact !== null && variant.keepsPeriod(findings.period.exact));
    const isSettled =
        isKnown &&
        others !== null &&
        !verdicts.includes(null) &&
        merged.length === 0 &&
        (isPeriodic || values.length === 0);
    const period = solutions.length > 0 && isPeriodic ? findings.period : null;
    const reach =
        center === undefined || !isSettled
            ? NaN
            : Math.max(0, ...values.map(({ value }) => Math.abs(value - center)));
    return {
        unknown,
        values: shown.map(({ value, exact }) => ({ value, exact })),
        period,
        isIdentity: false,
        isComplete: isSettled && center === undefined,
        hasMore: isSettled && shown.length < distinct.length,
        conditions: period === null ? [] : beyond,
        ...(center === undefined ? {} : { settled: { from: center - reach, to: center + reach } }),
    };
}
