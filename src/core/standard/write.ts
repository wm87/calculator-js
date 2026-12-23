import {
    operator,
    parentheses,
    row,
    subscript,
    superscript,
    symbol,
    text,
    type Notation,
} from '../calculus/notation.ts';
import type { Expression } from '../expression/parser.ts';
import type { BinaryOperator, FunctionName } from '../expression/tokenizer.ts';

const SYMBOLS: Readonly<Record<Exclude<BinaryOperator, '^'>, string>> = {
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

/** Klammern, die Bruchstrich, Wurzel oder Hochstellung überflüssig machen */
function withoutGroup(expression: Expression): Expression {
    return expression.type === 'group' ? withoutGroup(expression.body) : expression;
}

function writeNumber(source: string): Notation {
    const [mantissa = '', exponent] = source.replace(',', '.').split('E');
    const digits: Notation = { type: 'number', text: mantissa.replace(/^\./, '0.') };
    if (exponent === undefined) return digits;
    const size = exponent.replace('+', '').replace('-', '−');
    return row(
        digits,
        operator('·'),
        superscript({ type: 'number', text: '10' }, { type: 'number', text: size }),
    );
}

/** Setzt den Ausdruck so, wie er eingegeben wurde; `replaced` zeigt schon berechnete Teile. */
export function writeExpression(
    expression: Expression,
    replaced: (part: Expression) => Notation | undefined = () => undefined,
): Notation {
    const known = replaced(expression);
    if (known !== undefined) return known;
    const write = (part: Expression): Notation => writeExpression(part, replaced);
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
            return { type: 'number', text: parts.join(' ').replaceAll(',', '.') };
        }
        case 'constant':
        case 'variable':
            return symbol(expression.name);
        case 'ans':
            return text('Ans');
        case 'group':
            return parentheses(write(expression.body));
        case 'negate':
            return row(operator('−'), write(expression.operand));
        case 'postfix': {
            const operand = write(expression.operand);
            if (expression.operator === '²' || expression.operator === '³') {
                const exponent = expression.operator === '²' ? '2' : '3';
                return superscript(operand, { type: 'number', text: exponent });
            }
            return row(operand, operator(expression.operator));
        }
        case 'binary': {
            const { left, right, isCompact } = expression;
            if (expression.operator === '^') {
                return superscript(write(left), write(withoutGroup(right)));
            }
            if (expression.operator === '÷' && isCompact) {
                return {
                    type: 'fraction',
                    numerator: write(withoutGroup(left)),
                    denominator: write(withoutGroup(right)),
                };
            }
            if (expression.operator === '×' && isCompact) {
                return row(write(left), { type: 'times', isTight: true }, write(right));
            }
            return row(write(left), operator(SYMBOLS[expression.operator]), write(right));
        }
        case 'call':
            return writeCall(expression.name, expression.values, write);
    }
}

function writeCall(
    name: FunctionName,
    values: readonly Expression[],
    write: (part: Expression) => Notation,
): Notation {
    const [value, base] = values;
    if (value === undefined) return symbol(name);
    const inner = withoutGroup(value);
    if (name === 'abs') return { type: 'fenced', kind: 'bars', body: write(inner) };
    if (name === '√' || name === '∛') {
        return { type: 'root', radicand: write(inner), index: name === '√' ? 2 : 3 };
    }
    if (name === 'exp') return superscript(symbol('e'), write(inner));
    if (name === 'log' || name === 'log2') {
        const head: Notation = { type: 'function', name: 'log' };
        const index = name === 'log2' ? ({ type: 'number', text: '2' } as const) : null;
        const written = base === undefined ? index : write(base);
        return row(written === null ? head : subscript(head, written), parentheses(write(inner)));
    }
    const label: Notation = { type: 'function', name: LABELS[name] ?? name };
    const list = values.flatMap((part, index): Notation[] =>
        index === 0 ? [write(withoutGroup(part))] : [operator('; '), write(part)],
    );
    return row(label, parentheses(row(...list)));
}
