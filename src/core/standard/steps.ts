import { symbol, type Notation } from '../calculus/notation.ts';
import { certainSign, preciseValue, type Formula } from '../calculus/precise.ts';
import { MINUS_ONE, ONE, type Term } from '../calculus/term.ts';
import { CalculatorError } from '../errors.ts';
import { childrenOf, type Expression } from '../expression/parser.ts';
import type { BinaryOperator } from '../expression/tokenizer.ts';
import { buildFormula, evaluateResult, termOfNumber, type Environment } from './exact.ts';
import { formulaOfValue, NotExact, powerOf, productOf, sumOf, type Evaluation } from './formula.ts';
import { isRepetition, markRounded, present, presentBeside, splitApproximation } from './result.ts';
import { labelOf, nameOf, withoutGroup, writeExpression } from './write.ts';

export interface CalculationStep {
    readonly rule: string;
    /** Der ganze Ausdruck nach diesem Schritt; mit gerundeten Werten beginnt er mit ≈. */
    readonly formula: Notation;
}

const MAX_STEPS = 30;

const RULES: Readonly<Record<BinaryOperator, string>> = {
    '+': 'Addieren',
    '-': 'Subtrahieren',
    '×': 'Multiplizieren',
    '÷': 'Dividieren',
    '^': 'Potenzieren',
    mod: 'Rest bestimmen',
    nCr: 'Kombinationen zählen',
    nPr: 'Anordnungen zählen',
};
const POSTFIX_RULES = {
    '!': 'Fakultät',
    '%': 'Prozent: durch 100',
    '°': 'Grad umrechnen',
} as const;
/** Eigene Namen haben nur die hochgestellten Exponenten der Tasten x² und x³. */
const RAISED_RULES: ReadonlyMap<string, string> = new Map([
    ['2', 'Quadrieren'],
    ['3', 'Hoch drei'],
]);

/** Rechenoperationen in der Reihenfolge, in der sie nach den Vorrangregeln an die Reihe kommen */
function operationsOf(expression: Expression): Expression[] {
    switch (expression.type) {
        case 'angle':
        case 'number':
        case 'constant':
            return [];
        case 'ans':
        case 'variable':
            return [expression];
        case 'group':
            return operationsOf(expression.body);
        case 'negate':
            return operationsOf(expression.operand);
        case 'postfix':
            return [...operationsOf(expression.operand), expression];
        case 'binary':
            return [
                ...operationsOf(expression.left),
                ...operationsOf(expression.right),
                expression,
            ];
        case 'call':
            return [...expression.values.flatMap(operationsOf), expression];
    }
}

function ruleOf(expression: Expression): string {
    switch (expression.type) {
        case 'binary': {
            const { operator, right, isCompact } = expression;
            const isRaised = operator === '^' && isCompact && right.type === 'number';
            return (isRaised ? RAISED_RULES.get(right.text) : undefined) ?? RULES[operator];
        }
        case 'postfix':
            return POSTFIX_RULES[expression.operator];
        case 'call':
            if (expression.name === '√' || expression.name === '∛') return 'Wurzel ziehen';
            if (expression.name === 'abs') return 'Betrag';
            return `${labelOf(expression.name)} berechnen`;
        case 'ans':
        case 'variable':
            return 'Wert einsetzen';
        case 'negate':
            return 'Vorzeichen auflösen';
        case 'angle':
        case 'constant':
        case 'group':
        case 'number':
            return '';
    }
}

/** Wert eines berechneten Teils, wie er mit so vielen Ziffern in einer Zeile steht */
interface Shown {
    readonly content: Notation;
    readonly isRounded: boolean;
    /** Was dasteht, auch gerundet; `null`, wenn die Zahl zu groß oder zu klein zum Nachrechnen ist */
    readonly term: Term | null;
}

function valueOrNull<T>(compute: () => T): T | null {
    try {
        return compute();
    } catch (error) {
        if (error instanceof CalculatorError || error instanceof NotExact) return null;
        throw error;
    }
}

function show(value: Evaluation, digits: number): Shown {
    const { main, plain } = present(value, undefined, digits);
    const [isRounded, content] = splitApproximation(main);
    const term = isRounded ? valueOrNull(() => termOfNumber(plain)) : value.exact;
    return { content, isRounded, term };
}

/** Zwölf Ziffern wie im Ergebnis; wo sich die ersten aufheben, braucht eine Zeile mehr davon. */
const SHOWN_DIGITS = [12, 15, 18, 21, 25] as const;
/** Mehr Ziffern läse niemand. */
const MAX_SHOWN_DIGITS = 30;
/** So weit darf eine Zeile mit den Ziffern, die in ihr stehen, vom Ergebnis abweichen. */
const VISIBLE_ERROR = 1e-6;

type Values = ReadonlyMap<Expression, Evaluation>;

/** Schreibt den Ausdruck mit den Werten der schon berechneten Teile. */
class Progress {
    readonly #expression: Expression;
    readonly #environment: Environment;
    /** Werte aller Teile, auch der noch nicht gezeigten */
    readonly #values: Values;
    readonly #result: Formula;
    readonly #isZero: boolean;
    readonly #done = new Set<Expression>();
    readonly #shown = new Map<number, Map<Expression, Shown>>();
    /** Eine gerundete Zeile hat mindestens so viele Ziffern wie die, aus der sie entsteht. */
    #digits: number = SHOWN_DIGITS[0];

    constructor(
        expression: Expression,
        environment: Environment,
        values: Values,
        result: Evaluation,
    ) {
        this.#expression = expression;
        this.#environment = environment;
        this.#values = values;
        this.#result = formulaOfValue(result);
        this.#isZero = !certainSign(this.#result);
    }

    /**
     * Zeile, in der auch dieser Teil als Wert steht; `null`, wenn sie mit keiner lesbaren Zahl von
     * Ziffern zum Ergebnis führt, wie 9.33·10^157 − 9.33·10^157 zu (100! + 1) − 100!. Dann bleibt der
     * Teil bis zum nächsten Schritt unausgerechnet stehen.
     */
    add(operation: Expression): Notation | null {
        this.#done.add(operation);
        const digits = this.#fittingDigits();
        if (digits === null) {
            this.#done.delete(operation);
            return null;
        }
        const formula = this.write(digits);
        const isRounded = this.#hasRounded(this.#expression, digits);
        this.#digits = isRounded ? digits : SHOWN_DIGITS[0];
        return isRounded ? markRounded(formula) : formula;
    }

    write(digits: number = SHOWN_DIGITS[0]): Notation {
        return writeExpression(this.#expression, (part) => {
            const shown = this.#show(withoutGroup(part), digits);
            if (shown !== null) return shown.content;
            return part.type === 'variable' ? symbol(nameOf(part.name)) : undefined;
        });
    }

    #fittingDigits(): number | null {
        if (this.#leadsToResult(this.#digits)) return this.#digits;
        if (!this.#leadsToResult(MAX_SHOWN_DIGITS)) return null;
        const fits = (digits: number): boolean =>
            digits > this.#digits && this.#leadsToResult(digits);
        return SHOWN_DIGITS.find(fits) ?? MAX_SHOWN_DIGITS;
    }

    #show(part: Expression, digits: number): Shown | null {
        const value = this.#values.get(part);
        if (value === undefined || !this.#done.has(part)) return null;
        const known = this.#shown.get(digits) ?? new Map<Expression, Shown>();
        this.#shown.set(digits, known);
        const shown = known.get(part) ?? show(value, digits);
        known.set(part, shown);
        return shown;
    }

    /** Ob im Ausdruck eine gerundete Zahl steht; was in einem gezeigten Wert steckt, zählt nicht. */
    #hasRounded(expression: Expression, digits: number): boolean {
        const shown = this.#show(expression, digits);
        if (shown !== null) return shown.isRounded;
        return childrenOf(expression).some((part) => this.#hasRounded(part, digits));
    }

    /** Rechnet mit den Zahlen, die in der Zeile stehen; Teile ohne gerundete haben ihren Wert. */
    #formulaOf(part: Expression, digits: number): Formula {
        const shown = this.#show(part, digits);
        if (shown?.term === null) throw new NotExact();
        if (shown !== null) return shown.term;
        const value = this.#values.get(part);
        const known = value?.exact ?? value?.formula;
        if (known !== undefined && !this.#hasRounded(part, digits)) return known;
        return buildFormula(part, this.#environment, (inner) => this.#formulaOf(inner, digits));
    }

    /**
     * Verglichen wird das Verhältnis zum Ergebnis, denn auch 10^400 und 10^(−400) kommen vor. Neben
     * der Null zählt der Abstand.
     */
    #leadsToResult(digits: number): boolean {
        if (!this.#hasRounded(this.#expression, digits)) return true;
        const line = valueOrNull(() => this.#formulaOf(this.#expression, digits));
        if (line === null) return false;
        const { value } = this.#isZero
            ? preciseValue(sumOf(line, ONE))
            : preciseValue(productOf(line, powerOf(this.#result, MINUS_ONE)));
        return Math.abs(value - 1) <= VISIBLE_ERROR;
    }
}

/** Werte aller Rechnungen in der Reihenfolge der Schritte; ohne die, die sich nicht zeigen lassen */
function valuesOf(operations: readonly Expression[], environment: Environment): Values {
    const values = new Map<Expression, Evaluation>();
    for (const operation of operations) {
        // Auf 9^9^9 kann ein Ergebnis beruhen, das sich zeigen lässt, auf die Zahl selbst nicht.
        const value = valueOrNull(() =>
            evaluateResult(operation, environment, (part) => values.get(part)?.exact ?? undefined),
        );
        if (value !== null) values.set(operation, value);
    }
    return values;
}

/** Rechnet Schritt für Schritt; ein Schritt, nach dem noch dasselbe dasteht, entfällt. */
export function explain(expression: Expression, environment: Environment): CalculationStep[] {
    const operations = operationsOf(expression);
    const root = withoutGroup(expression);
    if (operations.length === 0 || operations.length > MAX_STEPS) return [];
    const result = valueOrNull(() => evaluateResult(root, environment));
    if (result === null) return [];

    const parts = operations.filter((operation) => operation !== root);
    const values = valuesOf(parts, environment);
    const progress = new Progress(expression, environment, values, result);
    const steps: CalculationStep[] = [];
    let last = progress.write();
    for (const operation of parts) {
        const formula = values.has(operation) ? progress.add(operation) : null;
        if (formula === null || isRepetition(formula, last)) continue;
        steps.push({ rule: ruleOf(operation), formula });
        last = formula;
    }
    const { main } = presentBeside(expression, result);
    // Steht das Ergebnis schon da, fallen höchstens noch überflüssige Klammern weg.
    const previous = isRepetition(main, last) ? steps.pop() : undefined;
    // In −√30 bleibt nur die Wurzel zu ziehen; das Vorzeichen steht schon da.
    const isSigned = root.type === 'negate' && steps.length === 0 && splitApproximation(main)[0];
    const rule = previous?.rule ?? ruleOf((isSigned ? parts.at(-1) : undefined) ?? root);
    return [...steps, { rule, formula: main }];
}
