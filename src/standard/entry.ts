import { withBudget } from '../core/budget.ts';
import {
    BINDING,
    enclose,
    operator,
    row,
    subscript,
    symbol,
    text,
    toText,
    type Notation,
} from '../core/calculus/notation.ts';
import type { Value } from '../core/calculus/value.ts';
import { CalculatorError } from '../core/errors.ts';
import { continueFromAns, describeWithAns } from '../core/expression/ans.ts';
import type { AngleUnit } from '../core/expression/evaluator.ts';
import { partsOf, variablesOf, type Expression } from '../core/expression/parser.ts';
import { dependsOnUnit, isAngle } from '../core/standard/angles.ts';
import { describeOutcome, remarksOn } from '../core/standard/domain.ts';
import { evaluateResult, type Environment } from '../core/standard/exact.ts';
import type { Evaluation } from '../core/standard/formula.ts';
import {
    chain,
    describe,
    insertionOf,
    isRepetition,
    isRounded,
    markRounded,
    MAX_INSERTED_LENGTH,
    present,
    presentationText,
    presentBeside,
    splitApproximation,
    writeExactly,
    writeNamed,
    type Detail,
} from '../core/standard/result.ts';
import { parseStatement, solve, type Solution, type Statement } from '../core/standard/solve.ts';
import { nameOf, writeExpression } from '../core/standard/write.ts';

/**
 * Rechnung mit Ergebnis. Sie nennt alles, wovon das Ergebnis abhängt, und bleibt deshalb wahr, wenn
 * sich Winkelmaß, ANS oder Variablen später ändern.
 */
export interface Entry {
    /** Eingabe, die mit demselben Winkelmaß und denselben Werten wieder dasselbe ergibt */
    readonly source: string;
    readonly statement: Statement;
    /** Winkelmaß, ANS und Variablen zum Zeitpunkt der Rechnung */
    readonly environment: Environment;
    readonly formula: Notation;
    /** Fehlt, wenn das Ergebnis nicht vom Winkelmaß abhängt. */
    readonly unit: AngleUnit | null;
    /** „Ans“ steht noch in der Eingabe, weil sich sein Wert nicht genau hinschreiben lässt. */
    readonly usesAns: boolean;
    /** Werte von ANS und Variablen, die eingegangen sind, etwa `r = 5` */
    readonly inputs: readonly Notation[];
    /** `7/12`, `≈ 1.414` oder `x = 3` */
    readonly result: Notation;
    readonly approximation: Notation | null;
    /** Einzelner Zahlenwert; fehlt bei Gleichungen mit mehreren Lösungen */
    readonly value: Evaluation | null;
    /** Zahl, die in die Eingabezeile übernommen und zu ANS wird; bei mehreren Lösungen die erste */
    readonly answer: Evaluation | null;
    /** Schreibweise zum Einsetzen in eine neue Rechnung, wenn möglich exakt */
    readonly insertion: string;
    readonly plain: string;
}

/** Schritte, um eine Rechnung mit ausgeschriebenem ANS zu prüfen, höchstens rund 0,3 Sekunden */
const SPELLING_BUDGET = 300_000;

// --- Was eingegeben wurde ------------------------------------------------------------------------

export const readStatement = (source: string, { variables }: Environment): Statement =>
    parseStatement(source, new Set(variables.keys()));

/** Mit einem Rechenzeichen am Anfang setzt die Eingabe das letzte Ergebnis fort. */
export const continueInput = (input: string, { ans }: Environment): string =>
    continueFromAns(input, ans !== null);

const sidesOf = (statement: Statement): readonly Expression[] =>
    statement.type === 'equation' ? [statement.left, statement.right] : [statement.expression];

export function writeStatement(statement: Statement, { variables }: Environment): Notation {
    const write = (side: Expression): Notation =>
        writeExpression(side, (part) =>
            part.type === 'variable'
                ? symbol(nameOf(part.name, variables.has(part.name)))
                : undefined,
        );
    switch (statement.type) {
        case 'calculation':
            return write(statement.expression);
        case 'assignment':
            return row(
                symbol(nameOf(statement.name)),
                operator(' = '),
                write(statement.expression),
            );
        case 'equation':
            return row(write(statement.left), operator(' = '), write(statement.right));
    }
}

// --- Wovon das Ergebnis abhängt ------------------------------------------------------------------

/** Variablen, deren gespeicherter Wert eingeht. Für die Unbekannte einer Gleichung zählt er nicht. */
function usedNames(statement: Statement): string[] {
    const names = new Set(sidesOf(statement).flatMap(variablesOf));
    if (statement.type === 'equation') names.delete(statement.unknown);
    return [...names];
}

type Dependencies = Pick<Entry, 'inputs' | 'unit' | 'usesAns'>;

function dependenciesOf(statement: Statement, environment: Environment): Dependencies {
    const { angleUnit, ans, variables } = environment;
    const sides = sidesOf(statement);
    const unit = sides.some(dependsOnUnit) ? angleUnit : null;
    const usesAns = sides.flatMap(partsOf).some(({ type }) => type === 'ans');
    const used = [
        ...(usesAns ? [[text('Ans'), ans] as const] : []),
        ...usedNames(statement).map(
            (name) => [symbol(nameOf(name)), variables.get(name) ?? null] as const,
        ),
    ];
    const inputs = used.flatMap(([name, value]) =>
        value === null ? [] : [writeNamed(name, value)],
    );
    return { unit, usesAns, inputs };
}

// --- ANS im Verlauf ------------------------------------------------------------------------------

/** Name, für den eine Gleichung oder Zuweisung erst einen Wert liefert */
function targetOf(statement: Statement): string | null {
    if (statement.type === 'calculation') return null;
    return statement.type === 'equation' ? statement.unknown : statement.name;
}

/** Rechnung hinter dem ANS einer Zeile, solange sie dort noch dasselbe heißt */
function originOf({ statement, environment }: Entry, earlier: readonly Entry[]): string | null {
    const { angleUnit, ans, variables } = environment;
    const origin = earlier.findLast(({ answer }) => answer === ans);
    if (origin === undefined || origin.statement.type === 'equation' || origin.usesAns) return null;
    const isSameUnit = origin.unit === null || origin.unit === angleUnit;
    const target = targetOf(statement);
    // In x = Ans nach sin(x) ist ANS eine feste Zahl; x = sin(x) wäre eine Gleichung.
    const hasSameValues = usedNames(origin.statement).every(
        (name) => name !== target && origin.environment.variables.get(name) === variables.get(name),
    );
    if (!isSameUnit || !hasSameValues) return null;
    return origin.source.split('=').at(-1)?.trim() ?? null;
}

/**
 * Genaue Schreibweise für ANS, denn „Ans“ heißt im Verlauf bald etwas anderes. Mit gerundeten
 * Ziffern wäre 2^100 − 2^100 dort nicht mehr null; dann steht die Rechnung selbst da.
 */
function writeAns(ans: Value, entry: Entry, earlier: readonly Entry[]): string | null {
    const origin = isRounded(present(ans)) ? originOf(entry, earlier) : null;
    return origin !== null && origin.length <= MAX_INSERTED_LENGTH ? origin : writeExactly(ans);
}

// --- Rechnen -------------------------------------------------------------------------------------

/** Übliche Namen für ganze Zahlen */
const COUNTERS = ['k', 'n', 'm', 'j', 'l'] as const;

/**
 * Vielfache einer Periode; eine gerundete bekommt einen Namen, denn k·≈ 6.28 ist keine Formel. Der
 * Zähler darf nicht wie eine Variable der Gleichung heißen, die in derselben Zeile steht. Variablen
 * sind immer klein geschrieben; N und T sind deshalb frei.
 */
function writeMultiples(period: Notation, used: readonly string[]): Notation {
    const [isApproximate] = splitApproximation(period);
    const counter = symbol(COUNTERS.find((name) => !used.includes(name)) ?? 'N');
    const factor = isApproximate ? symbol('T') : enclose(period, BINDING.product);
    const multiples = row(operator('+ '), counter, operator('·'), factor);
    return isApproximate ? row(multiples, text(' mit '), chain(factor, period)) : multiples;
}

function writeSolutions(
    solution: Solution,
    unit: AngleUnit,
    equation: Extract<Statement, { readonly type: 'equation' }>,
): Notation {
    const { values, unknown, period } = solution;
    if (values.length === 0) return describeOutcome(solution, unit, 'jede Zahl');
    const parts = values.flatMap((value, index): Notation[] => {
        const { main, approximation } = present(value);
        const name =
            values.length === 1
                ? symbol(unknown)
                : subscript(symbol(unknown), { type: 'number', text: String(index + 1) });
        const rounded = approximation === null ? [] : [markRounded(approximation)];
        return [...(index === 0 ? [] : [operator(', ')]), chain(name, main, ...rounded)];
    });
    if (period !== null) {
        const used = sidesOf(equation).flatMap(variablesOf);
        parts.push(text(', jeweils '), writeMultiples(present(period).main, used));
    }
    return row(...parts, ...remarksOn(solution, unit).flatMap((remark) => [text(', '), remark]));
}

type Outcome = Pick<Entry, 'answer' | 'approximation' | 'insertion' | 'plain' | 'result' | 'value'>;

function solveEquation(
    equation: Extract<Statement, { readonly type: 'equation' }>,
    environment: Environment,
): Outcome {
    const { unknown, ...solution } = solve(equation, environment);
    const name = nameOf(unknown, environment.variables.has(unknown));
    const [first = null] = solution.values;
    const presentation = first === null ? null : present(first);
    return {
        result: writeSolutions({ ...solution, unknown: name }, environment.angleUnit, equation),
        approximation: null,
        value: solution.values.length === 1 ? first : null,
        answer: first,
        insertion: presentation === null ? '' : insertionOf(presentation),
        plain: presentation?.plain ?? '',
    };
}

function evaluate(expression: Expression, environment: Environment): Outcome {
    const value = evaluateResult(expression, environment);
    const { main, approximation, plain } = presentBeside(expression, value);
    return {
        result: main,
        approximation,
        value,
        answer: value,
        insertion: insertionOf(present(value)),
        plain,
    };
}

function calculate(source: string, environment: Environment): Entry {
    const statement = readStatement(source, environment);
    const outcome =
        statement.type === 'equation'
            ? solveEquation(statement, environment)
            : evaluate(statement.expression, environment);
    return {
        source,
        statement,
        environment,
        formula: writeStatement(statement, environment),
        ...dependenciesOf(statement, environment),
        ...outcome,
    };
}

/** Was eine Eingabe ergibt, unabhängig davon, wie sie geschrieben ist */
const outcomeOf = ({ statement, result, value }: Entry): string =>
    value === null || statement.type === 'equation'
        ? toText(result)
        : presentationText(present(value));

/** Dieselbe Rechnung mit ausgeschriebenem ANS; `null`, wenn sie so nicht dasselbe ergäbe */
function spellOut(entry: Entry, earlier: readonly Entry[]): Entry | null {
    const { source, environment } = entry;
    const { ans } = environment;
    const written = ans === null ? null : writeAns(ans, entry, earlier);
    if (written === null) return null;
    try {
        const spelledOut = withBudget(
            SPELLING_BUDGET,
            () => calculate(describeWithAns(source, written), environment),
            () => null,
        );
        // Eingesetzt kann ein Text etwas anderes heißen: sin^(−1) ist die Umkehrfunktion.
        const isSame = spelledOut !== null && outcomeOf(spelledOut) === outcomeOf(entry);
        return isSame ? spelledOut : null;
    } catch (error) {
        // Ausgeschrieben kann die Eingabe zu lang sein.
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

/**
 * Rechnet eine Eingabe mit dem Wert von ANS. Für den Verlauf steht er ausgeschrieben da, wenn das
 * nichts am Ergebnis ändert; `earlier` sind die bisherigen Zeilen, aus denen der Text stammen kann.
 */
export function createEntry(
    input: string,
    environment: Environment,
    earlier: readonly Entry[] = [],
): Entry {
    const entry = calculate(continueInput(input, environment), environment);
    return (entry.usesAns ? spellOut(entry, earlier) : null) ?? entry;
}

// --- Ausgabe -------------------------------------------------------------------------------------

/** Was zum Ergebnis dazugehört, in Klammern dahinter: `(DEG, r = 5)`; oft nichts */
export function writeNotes({ unit, inputs }: Entry): Notation | null {
    const [first, ...others] = inputs;
    if (first === undefined) return unit === null ? null : text(` (${unit})`);
    const start = text(unit === null ? ' (' : ` (${unit}, `);
    return row(start, first, ...others.flatMap((input) => [text(', '), input]), text(')'));
}

/** Die Formel mit allem, wovon ihr Wert abhängt */
export function writeInput(entry: Entry): Notation {
    const notes = writeNotes(entry);
    return notes === null ? entry.formula : row(entry.formula, notes);
}

/** Ergebnis mit seinem Zeichen davor: `= 7/12`; Lösungen von Gleichungen bringen es schon mit. */
export function writeResult({ statement, result }: Entry): Notation {
    const isSigned = statement.type === 'equation' || splitApproximation(result)[0];
    return isSigned ? result : row(operator('= '), result);
}

/** Formel und Ergebnis in einer Zeile, die für sich allein stimmt */
export function writeLine(entry: Entry, hasApproximation = true): Notation {
    const { statement, formula, result, approximation } = entry;
    const notes = writeNotes(entry) ?? row();
    if (statement.type === 'equation') return row(formula, text(': '), result, notes);
    const rounded = hasApproximation && approximation !== null ? [markRounded(approximation)] : [];
    // r = 2.5 = 2.5 sagte dasselbe zweimal.
    const isRepeated =
        statement.type === 'assignment' &&
        isRepetition(result, writeExpression(statement.expression));
    return row(chain(formula, ...(isRepeated ? [] : [result]), ...rounded), notes);
}

/** Weitere Darstellungen des Ergebnisses im Winkelmaß der Rechnung */
export function describeEntry({ statement, environment, unit, value }: Entry): Detail[] {
    if (value === null) return [];
    const isMeasured = statement.type !== 'equation' && isAngle(statement.expression);
    const meaning = isMeasured ? 'angle' : unit === null ? 'number' : 'other';
    return describe(value, { angleUnit: environment.angleUnit, meaning });
}

/** `r = 2.5`, `ANS ≈ 0.333333333333` oder `ANS: zu groß` */
export function writeStored(name: string, value: Value): string {
    const presentation = present(value);
    if (presentation.plain === '') return `${name}: ${toText(presentation.main)}`;
    const isExact = presentation.approximation === null && !isRounded(presentation);
    return `${name} ${isExact ? '=' : '≈'} ${presentation.plain.replaceAll('-', '−')}`;
}
