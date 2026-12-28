import { RangeProgram, type Range } from '../calculus/range.ts';
import type { Term } from '../calculus/term.ts';
import { CalculatorError } from '../errors.ts';
import { roundHalfAway } from '../expression/math-functions.ts';
import { variablesOf, type Expression } from '../expression/parser.ts';
import type { BinaryOperator, FunctionName } from '../expression/tokenizer.ts';
import { isNearZero, isZero, MEASURED, settle, sizeOf, type Entry, type Rounded } from './field.ts';

/** Werte von Funktionen an gerundeten Stellen, mit Schranken für alle Zahlen in deren Rahmen */

export const tooVague = (): CalculatorError =>
    new CalculatorError('domain', 'Die Zahl ist für diese Funktion zu ungenau');

const largestIn = ({ low, high }: Range): number => Math.max(Math.abs(low), Math.abs(high));

/** Bereich der Werte über einem Intervall; `null`, wo der Term nicht überall erklärt ist */
function rangeOver(program: RangeProgram, x: Range): Range | null {
    const range = program.evaluate(x, 0)?.[0];
    return range !== undefined && program.isTotal && Number.isFinite(range.high - range.low)
        ? range
        : null;
}

/** Genug, damit die Schranken auch dann eng bleiben, wenn die Zahl mehrmals im Term steht */
const PIECES = 64;

/** Bereich eines Terms von x im ganzen Rahmen einer Zahl. Über eine Polstelle hinweg gibt es keinen. */
function rangeAround(program: RangeProgram, { value, error }: Rounded): Range {
    const reach = error + Number.EPSILON * Math.abs(value);
    const ends = Array.from(
        { length: PIECES + 1 },
        (_, index) => value + reach * ((2 * index) / PIECES - 1),
    );
    const ranges = ends.slice(1).map((high, index): Range => {
        const range = rangeOver(program, { low: ends[index] ?? high, high });
        if (range === null) throw tooVague();
        return range;
    });
    return {
        low: Math.min(...ranges.map(({ low }) => low)),
        high: Math.max(...ranges.map(({ high }) => high)),
    };
}

/** Krumme Anteile, damit nicht alle Stellen auf Nullstellen einer Schwingung fallen */
const SHARES = [-1, -0.618, -0.382, 0.382, 0.618, 1];

/** Größe der Werte weiter weg von der Stelle; erst daneben zeigt sich, ob ein Wert um 0 klein ist. */
function sizeBeside(program: RangeProgram, argument: Rounded): number {
    const sizes = SHARES.map((share) => {
        const x = argument.value + share * sizeOf(argument);
        const range = rangeOver(program, { low: x, high: x });
        return range === null ? 0 : largestIn(range);
    });
    return Math.max(...sizes);
}

/**
 * Wert eines Terms von x. Nach vielen Schwingungen bliebe nur, was für jede Zahl gilt; das ist keine
 * Auskunft mehr.
 */
export function enclose(term: Term, argument: Rounded): Entry {
    const program = new RangeProgram(term);
    const range = rangeAround(program, argument);
    const rounding = Number.EPSILON * largestIn(range) + Number.MIN_VALUE;
    const result = {
        value: range.low + (range.high - range.low) / 2,
        error: ((range.high - range.low) / 2 + rounding) * MEASURED,
        size: sizeBeside(program, argument),
    };
    if (isZero(result) && !isNearZero(result)) throw tooVague();
    return settle(result);
}

/** Funktionen mit Stufen; dazwischen sind sie konstant, und keine fällt. */
const STEPS: Partial<Readonly<Record<FunctionName, (value: number) => number>>> = {
    ceil: Math.ceil,
    floor: Math.floor,
    round: roundHalfAway,
    sign: Math.sign,
};

const binary = (operator: BinaryOperator, left: Expression, right: Expression): Expression => ({
    type: 'binary',
    operator,
    left,
    right,
    isCompact: false,
});

const literal = (value: number): Expression => {
    const magnitude: Expression = { type: 'number', text: String(Math.abs(value)) };
    return value < 0 ? { type: 'negate', operand: magnitude } : magnitude;
};

/** Jeder weitere Vergleich ohne feststehenden Sieger verdoppelt den Ausdruck. */
const MAX_OPEN_COMPARISONS = 6;

/**
 * Ersetzt in einem Ausdruck von `name`, wofür es keinen Term gibt: floor(u) durch die Zahl, die es
 * im ganzen Rahmen ist, u mod v durch u − k·v mit festem k. Liegt eine Stufe im Rahmen, steht das
 * Ergebnis nicht fest.
 */
export function resolveSteps(
    expression: Expression,
    name: string,
    argument: Rounded,
    translate: (part: Expression) => Term,
): Expression {
    const stepOf = (part: Expression, round: (value: number) => number): Expression => {
        const { low, high } = rangeAround(new RangeProgram(translate(part)), argument);
        const value = round(low);
        if (value !== round(high) || !Number.isSafeInteger(value)) throw tooVague();
        return literal(value);
    };
    let comparisons = 0;
    /** Das Größere von beiden, bei min das Kleinere: a, b oder (a + b ± |a − b|)/2 */
    const extremeOf = (a: Expression, b: Expression, isLargest: boolean): Expression => {
        const difference = binary('-', a, b);
        const { low, high } = rangeAround(new RangeProgram(translate(difference)), argument);
        if (low >= 0) return isLargest ? a : b;
        if (high <= 0) return isLargest ? b : a;
        comparisons += 1;
        if (comparisons > MAX_OPEN_COMPARISONS) throw tooVague();
        const distance: Expression = { type: 'call', name: 'abs', values: [difference] };
        const total = binary(isLargest ? '+' : '-', binary('+', a, b), distance);
        return binary('÷', total, literal(2));
    };
    const resolve = (part: Expression): Expression => {
        if (!variablesOf(part).includes(name)) return part;
        switch (part.type) {
            case 'group':
                return { ...part, body: resolve(part.body) };
            case 'negate':
            case 'postfix':
                return { ...part, operand: resolve(part.operand) };
            case 'binary': {
                const [left, right] = [resolve(part.left), resolve(part.right)];
                if (part.operator !== 'mod') return { ...part, left, right };
                const count = stepOf(binary('÷', left, right), Math.floor);
                return binary('-', left, binary('×', count, right));
            }
            case 'call': {
                const values = part.values.map(resolve);
                const [first] = values;
                const round = STEPS[part.name];
                if (first !== undefined && round !== undefined) return stepOf(first, round);
                if (part.name !== 'max' && part.name !== 'min') return { ...part, values };
                return values.reduce((a, b) => extremeOf(a, b, part.name === 'max'));
            }
            case 'angle':
            case 'ans':
            case 'constant':
            case 'number':
            case 'variable':
                return part;
        }
    };
    return resolve(expression);
}
