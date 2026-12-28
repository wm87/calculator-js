import { CalculatorError } from '../errors.ts';
import { rational } from '../exact/rational.ts';
import type { AngleUnit } from '../expression/evaluator.ts';
import { parseExpression, type Expression } from '../expression/parser.ts';
import { findTokens } from '../expression/tokenizer.ts';
import { ANGLE_FUNCTIONS } from './angle.ts';
import { focusOf } from './focus.ts';

export interface Replacement {
    readonly source: string;
    /** Lage des neuen Winkels in `source`, ohne seine Klammern */
    readonly start: number;
    readonly end: number;
}

/** Namen der Winkelfunktionen, auch mit arc davor, nicht aber sinh */
const NAMES = new RegExp(`(?:a(?:r[ck])?)?(?:${ANGLE_FUNCTIONS.join('|')})(?!h)`, 'gi');

const isGroup = (part: unknown): part is Extract<Expression, { readonly type: 'group' }> =>
    typeof part === 'object' && part !== null && 'type' in part && part.type === 'group';

/** Aufbau eines Ausdrucks; Klammern, die nichts ändern, zählen nicht mit. */
function shapeOf(expression: Expression | null): string {
    return JSON.stringify(expression, (_, part: unknown) => {
        let inner = part;
        while (isGroup(inner)) inner = inner.body;
        return inner;
    });
}

function parseOrNull(source: string): Expression | null {
    try {
        return parseExpression(source);
    } catch (error) {
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

const isPower = (expression: Expression | null): boolean =>
    expression?.type === 'binary' && expression.operator === '^';

/**
 * Wo hinter dem Namen der Winkel beginnt; ein Leerzeichen davor zählt schon zu ihm. Zwischen beiden
 * steht vielleicht ein Exponent: sin²(x), sin^√2(x), sin^(1+1)(x). Auch wo er endet, weiß nur der
 * Parser: Er ist das kürzeste Stück, das hinter einer 1 eine vollständige Potenz ergibt.
 */
function skipExponent(source: string, from: number): number {
    const rest = source.slice(from);
    if (!/^\s*[\^⁺⁻⁰¹²³⁴-⁹]/u.test(rest)) return from;
    const last = findTokens(rest).find(({ end }) => isPower(parseOrNull(`1${rest.slice(0, end)}`)));
    return from + (last?.end ?? 0);
}

/** Ob auf eine Funktion samt Exponent ein Winkel folgt: sin² nimmt einen, arcsin und sin⁻¹ nicht. */
function takesAngle(head: string): boolean {
    const call = parseOrNull(`${head}(1)`);
    return call !== null && focusOf(call).name !== null;
}

/**
 * Setzt in die erste Winkelfunktion einen neuen Winkel ein und lässt den Rest der Eingabe stehen.
 * Wo der alte Winkel endet, weiß nur der Parser: sin 30° + 1, cos|−60|, sin 2π. Gesucht ist
 * deshalb das Stück, das sich einklammern lässt, ohne dass sich am Ausdruck etwas ändert.
 */
export function replaceArgument(source: string, angle: string): Replacement | null {
    const original = parseOrNull(source);
    if (original === null) return null;
    const [shape, wanted] = [shapeOf(original), shapeOf(parseOrNull(angle))];
    for (const match of source.matchAll(NAMES)) {
        const start = skipExponent(source, match.index + match[0].length);
        if (!takesAngle(source.slice(match.index, start))) continue;
        for (let end = start + 1; end <= source.length; end += 1) {
            const argument = source.slice(start, end);
            if (parseOrNull(argument) === null) continue;
            const [before, after] = [`${source.slice(0, start)}(`, `)${source.slice(end)}`];
            const wrapped = parseOrNull(before + argument + after);
            if (wrapped === null || shapeOf(wrapped) !== shape) continue;
            // In sin(20 + 10) ließe sich auch 20 einklammern; gemeint ist der ganze Winkel.
            const changed = parseOrNull(before + angle + after);
            if (changed === null || shapeOf(focusOf(changed).angle) !== wanted) continue;
            const position = before.length;
            return {
                source: before + angle + after,
                start: position,
                end: position + angle.length,
            };
        }
    }
    return null;
}

/** Ganze Grad exakt im gewählten Maß: 30 wird zu π/6 oder 100/3 */
export function writeWholeDegrees(degrees: number, unit: AngleUnit): string {
    const count = BigInt(degrees);
    if (unit === 'DEG' || count === 0n) return String(count);
    const { n, d } = unit === 'GON' ? rational(10n * count, 9n) : rational(count, 180n);
    const numerator = unit === 'GON' ? String(n) : `${n === 1n ? '' : n}π`;
    return d === 1n ? numerator : `${numerator}/${d}`;
}
