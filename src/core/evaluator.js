// src/core/evaluator.js
import { tokenize } from './tokenizer.js';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const UNARY_FUNCTIONS = new Set([
    'sin',
    'cos',
    'tan',
    'sin⁻¹',
    'cos⁻¹',
    'tan⁻¹',
    'asin',
    'acos',
    'atan',
    'sinh',
    'cosh',
    'tanh',
    '√',
    'log',
    'ln',
]);
const POSTFIX_OPERATORS = new Set(['!', '²', '³', '%']);
const BINARY_OPERATORS = new Set(['+', '-', '×', '÷', 'mod', '^']);
const RIGHT_ASSOCIATIVE = new Set(['^', ...UNARY_FUNCTIONS]);

function factorial(n) {
    if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return NaN;
    if (n > 170) return Infinity;
    let acc = 1;
    for (let i = 2; i <= n; i++) acc *= i;
    return acc;
}

function precedence(op) {
    if (op === '(') return 0;
    if (op === '+' || op === '-') return 1;
    if (op === '×' || op === '÷' || op === 'mod') return 2;
    if (op === 'unary-') return 3;
    if (op === '^') return 4;
    if (POSTFIX_OPERATORS.has(op)) return 5;
    if (UNARY_FUNCTIONS.has(op)) return 6;
    return 0;
}

function normalizeTrig(v) {
    return Math.abs(v) < 1e-15 ? 0 : v;
}

function popOperand(numStack) {
    if (numStack.length === 0) throw new Error('Missing operand');
    return numStack.pop();
}

function applyOperator(numStack, opStack, angleUnit) {
    const op = opStack.pop();
    if (!op) return;

    if (op === 'unary-') {
        numStack.push(-popOperand(numStack));
        return;
    }

    if (POSTFIX_OPERATORS.has(op)) {
        const a = popOperand(numStack);
        if (op === '!') numStack.push(factorial(a));
        if (op === '²') numStack.push(a ** 2);
        if (op === '³') numStack.push(a ** 3);
        if (op === '%') numStack.push(a / 100);
        return;
    }

    if (UNARY_FUNCTIONS.has(op)) {
        const a = popOperand(numStack);
        const toRadians = (value) => (angleUnit === 'DEG' ? value * DEG_TO_RAD : value);
        const fromRadians = (value) => (angleUnit === 'DEG' ? value * RAD_TO_DEG : value);
        switch (op) {
            case 'sin':
                numStack.push(normalizeTrig(Math.sin(toRadians(a))));
                break;
            case 'cos':
                numStack.push(normalizeTrig(Math.cos(toRadians(a))));
                break;
            case 'tan':
                if (Math.abs(Math.cos(toRadians(a))) < 1e-15) {
                    throw new Error('Tangens nicht definiert');
                }
                numStack.push(normalizeTrig(Math.tan(toRadians(a))));
                break;
            case 'sin⁻¹':
            case 'asin':
                numStack.push(fromRadians(Math.asin(a)));
                break;
            case 'cos⁻¹':
            case 'acos':
                numStack.push(fromRadians(Math.acos(a)));
                break;
            case 'tan⁻¹':
            case 'atan':
                numStack.push(fromRadians(Math.atan(a)));
                break;
            case 'sinh':
                numStack.push(Math.sinh(a));
                break;
            case 'cosh':
                numStack.push(Math.cosh(a));
                break;
            case 'tanh':
                numStack.push(Math.tanh(a));
                break;
            case '√':
                numStack.push(Math.sqrt(a));
                break;
            case 'log':
                numStack.push(Math.log10(a));
                break;
            case 'ln':
                numStack.push(Math.log(a));
                break;
        }
        return;
    }

    const b = popOperand(numStack);
    const a = popOperand(numStack);
    switch (op) {
        case '+':
            numStack.push(a + b);
            break;
        case '-':
            numStack.push(a - b);
            break;
        case '×':
            numStack.push(a * b);
            break;
        case '÷':
            if (b === 0) throw new Error('Division by zero');
            numStack.push(a / b);
            break;
        case 'mod':
            if (b === 0) throw new Error('Modulo by zero');
            numStack.push(a % b);
            break;
        case '^':
            numStack.push(a ** b);
            break;
        default:
            throw new Error(`Unknown operator: ${op}`);
    }
}

export function evaluateTokens(tokens, { angleUnit = 'DEG' } = {}) {
    if (!Array.isArray(tokens) || tokens.length === 0) throw new Error('Empty expression');
    if (angleUnit !== 'DEG' && angleUnit !== 'RAD') {
        throw new Error('Winkelmodus muss DEG oder RAD sein');
    }

    const numStack = [];
    const opStack = [];
    let expectingOperand = true;

    for (const token of tokens) {
        if (/^\d+(?:\.\d+)?$/.test(token)) {
            if (!expectingOperand) throw new Error('Unexpected operand');
            numStack.push(Number(token));
            expectingOperand = false;
        } else if (token === 'π') {
            if (!expectingOperand) throw new Error('Unexpected operand');
            numStack.push(Math.PI);
            expectingOperand = false;
        } else if (token === 'e') {
            if (!expectingOperand) throw new Error('Unexpected operand');
            numStack.push(Math.E);
            expectingOperand = false;
        } else if (token === '(') {
            if (!expectingOperand) throw new Error('Missing operator');
            opStack.push(token);
            expectingOperand = true;
        } else if (token === ')') {
            if (expectingOperand) throw new Error('Missing operand');
            while (opStack.length && opStack.at(-1) !== '(') {
                applyOperator(numStack, opStack, angleUnit);
            }
            if (opStack.pop() !== '(') throw new Error('Mismatched parentheses');
            expectingOperand = false;
        } else if (token === '-' && expectingOperand) {
            opStack.push('unary-');
            expectingOperand = true;
        } else if (UNARY_FUNCTIONS.has(token)) {
            if (!expectingOperand) throw new Error('Missing operator');
            opStack.push(token);
            expectingOperand = true;
        } else if (POSTFIX_OPERATORS.has(token)) {
            if (expectingOperand) throw new Error('Missing operand');
            while (
                opStack.length &&
                opStack.at(-1) !== '(' &&
                precedence(opStack.at(-1)) >= precedence(token)
            ) {
                applyOperator(numStack, opStack, angleUnit);
            }
            opStack.push(token);
            expectingOperand = false;
        } else if (BINARY_OPERATORS.has(token)) {
            if (expectingOperand) throw new Error('Missing operand');
            const rightAssoc = RIGHT_ASSOCIATIVE.has(token);
            while (opStack.length && opStack.at(-1) !== '(') {
                const topPrec = precedence(opStack.at(-1));
                const tokPrec = precedence(token);
                if (topPrec > tokPrec || (!rightAssoc && topPrec === tokPrec)) {
                    applyOperator(numStack, opStack, angleUnit);
                } else {
                    break;
                }
            }
            opStack.push(token);
            expectingOperand = true;
        } else {
            throw new Error(`Unknown token: ${token}`);
        }
    }

    if (expectingOperand) throw new Error('Missing operand');
    while (opStack.length) {
        if (opStack.at(-1) === '(') throw new Error('Unclosed parenthesis');
        applyOperator(numStack, opStack, angleUnit);
    }

    if (numStack.length !== 1) throw new Error('Malformed expression');
    return numStack[0];
}

export function calculate(expression, options) {
    const clean = String(expression ?? '').trim();
    let history = `${clean} =`;

    try {
        const tokens = tokenize(clean);
        history = `${tokens.join('')} =`;
        const raw = evaluateTokens(tokens, options);
        if (typeof raw !== 'number' || Number.isNaN(raw)) {
            return { history, result: 'Math Error', error: 'NaN' };
        }
        return {
            history,
            result: Number.isFinite(raw) ? Number(raw.toPrecision(12)) : 'Infinity',
        };
    } catch (err) {
        return { history, result: 'Error', error: err instanceof Error ? err.message : 'Error' };
    }
}
