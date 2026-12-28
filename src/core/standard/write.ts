import {
    BINDING,
    enclose,
    numeral,
    operator,
    parentheses,
    row,
    startsWithDigit,
    subscript,
    superscript,
    symbol,
    text,
    writeFormatted,
    type Notation,
    type OperatorSymbol,
} from '../calculus/notation.ts';
import type { Expression } from '../expression/parser.ts';
import type { BinaryOperator, FunctionName } from '../expression/tokenizer.ts';

const SYMBOLS: Readonly<Record<Exclude<BinaryOperator, '^'>, OperatorSymbol>> = {
    '+': ' + ',
    '-': ' − ',
    '×': ' × ',
    '÷': ' ÷ ',
    mod: ' mod ',
    nCr: ' nCr ',
    nPr: ' nPr ',
};

const LABELS: Readonly<Partial<Record<FunctionName, string>>> = {
    acos: 'arccos',
    acosh: 'arcosh',
    asin: 'arcsin',
    asinh: 'arsinh',
    atan: 'arctan',
    atanh: 'artanh',
};

/** Name einer Funktion, wie er in der Formel steht */
export const labelOf = (name: FunctionName): string => LABELS[name] ?? name;

/** Der Speicher heißt wie seine Tasten M; ohne Wert ist m ein Buchstabe wie jeder andere. */
export const nameOf = (variable: string, isStored = true): string =>
    variable === 'm' && isStored ? 'M' : variable;

/** Klammern, die Bruchstrich, Wurzel oder Hochstellung überflüssig machen */
export function withoutGroup(expression: Expression): Expression {
    return expression.type === 'group' ? withoutGroup(expression.body) : expression;
}

/** `.5` und `1E0010` wie im Ergebnis: 0.5 und 1·10¹⁰ */
const writeNumber = (source: string): Notation =>
    writeFormatted(source.replace(/^\./, '0.').replace(/(E[+-]?)0+(?=\d)/, '$1'));

type Binary = Extract<Expression, { type: 'binary' }>;
type Write = (part: Expression, isLeading?: boolean) => Notation;

/**
 * Setzt den Ausdruck so, wie er eingegeben wurde; `replaced` zeigt schon berechnete Teile. Werte
 * und Zehnerpotenzen bringen eigene Rechenzeichen mit. Sie werden geklammert, wo die Umgebung sie
 * sonst zerreißen würde: 5 ÷ (2·10³) und (3·√2)².
 */
export function writeExpression(
    expression: Expression,
    replaced: (part: Expression) => Notation | undefined = () => undefined,
    isLeading = true,
): Notation {
    const known = replaced(expression);
    if (known !== undefined) return known;
    const write: Write = (part, isFirst = true) => writeExpression(part, replaced, isFirst);
    switch (expression.type) {
        case 'number':
            return writeNumber(expression.text);
        case 'angle': {
            const { degrees, minutes, seconds } = expression;
            const parts = [
                `${degrees}°`,
                ...(minutes === '0' && seconds === '0' ? [] : [`${minutes}′`]),
                ...(seconds === '0' ? [] : [`${seconds}″`]),
            ];
            return numeral(parts.join(' '));
        }
        case 'constant':
        case 'variable':
            return symbol(expression.name);
        case 'ans':
            return text('Ans');
        case 'group':
            return parentheses(write(expression.body));
        case 'negate':
            return row(operator('−'), enclose(write(expression.operand), BINDING.product));
        case 'postfix':
            return row(
                enclose(write(expression.operand), BINDING.atom),
                operator(expression.operator),
            );
        case 'binary':
            return writeBinary(expression, write, isLeading);
        case 'call':
            return writeCall(expression.name, expression.values, write);
    }
}

/** Nur am Anfang darf ein Vorzeichen ohne Klammern stehen: −3 × 4, aber 5 − (−3) × 4. */
function writeBinary(
    { operator: name, left, right, isCompact }: Binary,
    write: Write,
    isLeading: boolean,
): Notation {
    if (name === '^') return superscript(write(left), write(withoutGroup(right)));
    if (name === '÷' && isCompact) {
        return {
            type: 'fraction',
            numerator: write(withoutGroup(left)),
            denominator: write(withoutGroup(right)),
        };
    }
    const second = write(right, false);
    if (name === '+' || name === '-') {
        return row(write(left), operator(SYMBOLS[name]), enclose(second, BINDING.product));
    }
    if (name === 'nCr' || name === 'nPr') {
        return row(
            enclose(write(left), BINDING.choice),
            operator(SYMBOLS[name]),
            enclose(second, BINDING.power),
        );
    }
    const first = enclose(write(left, isLeading), isLeading ? BINDING.sign : BINDING.product);
    if (name === '×') {
        const factor = enclose(second, BINDING.product);
        const isVisible = !isCompact || startsWithDigit(factor);
        const sign = operator(isCompact ? '·' : SYMBOLS[name]);
        return row(first, isVisible ? sign : { type: 'times', isTight: true }, factor);
    }
    // Hinter ÷ und mod gehörte von 2·10³ nur die Zwei dazu.
    return row(first, operator(SYMBOLS[name]), enclose(second, BINDING.choice));
}

function writeCall(name: FunctionName, values: readonly Expression[], write: Write): Notation {
    const [value, base] = values;
    if (value === undefined) return symbol(name);
    const inner = withoutGroup(value);
    if (name === 'abs') return { type: 'fenced', kind: 'bars', body: write(inner) };
    if (name === '√' || name === '∛') {
        return { type: 'root', radicand: write(inner), index: name === '√' ? 2 : 3, isReal: true };
    }
    if (name === 'exp') return superscript(symbol('e'), write(inner));
    if (name === 'log') {
        const head: Notation = { type: 'function', name };
        const index = base === undefined ? null : write(withoutGroup(base));
        return row(index === null ? head : subscript(head, index), parentheses(write(inner)));
    }
    const label: Notation = { type: 'function', name: labelOf(name) };
    const list = values.flatMap((part, index): Notation[] =>
        index === 0 ? [write(withoutGroup(part))] : [operator('; '), write(part)],
    );
    return row(label, parentheses(row(...list)));
}
