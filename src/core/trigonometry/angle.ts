import { operator, parentheses, row, text, type Notation } from '../calculus/notation.ts';
import {
    call,
    integer,
    isNumber,
    PI,
    product,
    quotient,
    reciprocal,
    subtract,
    TWO,
    type Term,
} from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import { CalculatorError } from '../errors.ts';
import { add, fromNumber, rational, toNumber, type Rational } from '../exact/rational.ts';
import { FULL_TURN, type AngleUnit } from '../expression/evaluator.ts';
import { applyFunction, fromRadians, toRadians } from '../expression/math-functions.ts';
import { partsOf, type Expression } from '../expression/parser.ts';
import type { FunctionName } from '../expression/tokenizer.ts';
import { floorOf, fromRadianTerm, tidy, toRadianTerm, withExact } from '../standard/exact.ts';
import {
    chain as equation,
    present,
    writeSexagesimal,
    type Presentation,
} from '../standard/result.ts';
import type { CalculationStep } from '../standard/steps.ts';

export const ANGLE_FUNCTIONS = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc'] as const;
export type AngleFunction = (typeof ANGLE_FUNCTIONS)[number];
export type Quadrant = 1 | 2 | 3 | 4;

export interface AngleReport {
    readonly unit: AngleUnit;
    readonly angle: Value;
    /** Ganze Umdrehungen, die im Winkel stecken; bei negativen Winkeln negativ */
    readonly turns: bigint;
    /** Derselbe Winkel zwischen null und einer vollen Umdrehung */
    readonly principal: Value;
    /** `null` auf den Achsen */
    readonly quadrant: Quadrant | null;
    /** Spitzer Winkel zur x-Achse; er bestimmt den Betrag aller Funktionswerte. */
    readonly reference: Value;
    /** Ohne Wert, wo die Funktion eine Polstelle hat */
    readonly functions: Readonly<Record<AngleFunction, Value | null>>;
}

const FULL_TERMS: Readonly<Record<AngleUnit, Term>> = {
    DEG: integer(360),
    RAD: product(TWO, PI),
    GON: integer(400),
};
const QUADRANT_NAMES = ['I', 'II', 'III', 'IV'] as const;
/** Vorzeichen von Sinus und Kosinus in den vier Quadranten */
const SIGNS = { sin: [1, 1, -1, -1], cos: [1, -1, -1, 1] } as const;

export const quadrantName = (quadrant: Quadrant): string => QUADRANT_NAMES[quadrant - 1] ?? '';

/** Anteil an einer vollen Umdrehung; exakt für alle rationalen Vielfachen von π */
function shareOfTurn({ value, exact }: Value, unit: AngleUnit): Rational {
    const ratio = exact === null ? null : tidy(quotient(exact, FULL_TERMS[unit]));
    return ratio !== null && isNumber(ratio) ? ratio.value : fromNumber(value / FULL_TURN[unit]);
}

/** Abstand zur x-Achse im jeweiligen Quadranten, aus dem Winkel und einer halben Umdrehung */
const REFERENCES: readonly ((angle: number, half: number) => number)[] = [
    (angle) => angle,
    (angle, half) => half - angle,
    (angle, half) => angle - half,
    (angle, half) => 2 * half - angle,
];
const REFERENCE_TERMS: readonly ((angle: Term, half: Term) => Term)[] = [
    (angle) => angle,
    (angle, half) => subtract(half, angle),
    (angle, half) => subtract(angle, half),
    (angle, half) => subtract(product(TWO, half), angle),
];

function referenceOf({ value, exact }: Value, index: number, unit: AngleUnit): Value {
    const [compute, build] = [REFERENCES[index], REFERENCE_TERMS[index]];
    if (compute === undefined || build === undefined) return { value, exact };
    const reference = compute(value, FULL_TURN[unit] / 2);
    if (exact === null) return { value: reference, exact };
    return withExact(reference, () => build(exact, quotient(FULL_TERMS[unit], TWO)));
}

/** Exakter Term der Winkelfunktion; Kehrwerte entstehen aus Sinus und Kosinus. */
export function functionTerm(name: AngleFunction, radians: Term): Term {
    switch (name) {
        case 'sin':
        case 'cos':
        case 'tan':
            return call(name, radians);
        case 'cot':
            return quotient(call('cos', radians), call('sin', radians));
        case 'sec':
            return reciprocal(call('cos', radians));
        case 'csc':
            return reciprocal(call('sin', radians));
    }
}

function valueAt(name: AngleFunction, angle: Value, unit: AngleUnit): Value | null {
    try {
        const value = applyFunction(name, [angle.value], unit);
        const { exact } = angle;
        if (exact === null) return { value, exact: null };
        return withExact(value, () => functionTerm(name, toRadianTerm(exact, unit)));
    } catch (error) {
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

export function convertAngle({ value, exact }: Value, from: AngleUnit, to: AngleUnit): Value {
    if (from === to) return { value, exact };
    const converted = fromRadians(toRadians(value, from), to);
    if (exact === null) return { value: converted, exact };
    return withExact(converted, () => fromRadianTerm(toRadianTerm(exact, from), to));
}

export function describeAngle(angle: Value, unit: AngleUnit): AngleReport {
    const share = shareOfTurn(angle, unit);
    const turns = floorOf(share);
    const rest = add(share, rational(-turns));
    const quarters = rational(rest.n * 4n, rest.d);
    const index = Number(floorOf(quarters));
    const isOnAxis = quarters.d === 1n;
    const { exact } = angle;
    const principal =
        exact === null
            ? { value: toNumber(rest) * FULL_TURN[unit], exact: null }
            : withExact(toNumber(rest) * FULL_TURN[unit], () =>
                  subtract(exact, product(integer(turns), FULL_TERMS[unit])),
              );
    const functions = Object.fromEntries(
        ANGLE_FUNCTIONS.map((name) => [name, valueAt(name, principal, unit)]),
    ) as Record<AngleFunction, Value | null>;
    return {
        unit,
        angle,
        turns,
        principal,
        quadrant: isOnAxis ? null : ((index + 1) as Quadrant),
        reference: referenceOf(principal, index, unit),
        functions,
    };
}

// --- Schreibweisen -------------------------------------------------------------------------------

/** Auch lange Wurzelausdrücke wie sin 36° sind hier als exakter Wert willkommen. */
const MAX_FUNCTION_COST = 34;
export const presentFunction = (value: Value): Presentation => present(value, MAX_FUNCTION_COST);

/** Winkel mit seinem Einheitenzeichen: 30°, 50 gon; das Bogenmaß hat keines. */
export function writeAngle(angle: Value, unit: AngleUnit): Notation {
    const { main } = present(angle);
    if (unit === 'RAD') return main;
    return row(main, text(unit === 'DEG' ? '°' : ' gon'));
}

/** Winkel in Grad, Minuten und Sekunden */
export function writeDegrees({ value, exact }: Value): Notation {
    const degrees = exact !== null && isNumber(exact) ? exact.value : fromNumber(value);
    return writeSexagesimal(degrees);
}

const named = (name: string, argument: Notation): Notation =>
    row({ type: 'function', name }, parentheses(argument));

/** Führt einen Funktionswert auf den Bezugswinkel im ersten Quadranten zurück. */
export function explainFunction(report: AngleReport, name: AngleFunction): CalculationStep[] {
    const { unit, angle, turns, principal, quadrant, reference, functions } = report;
    const write = (value: Value): Notation => writeAngle(value, unit);
    const full = write({ value: FULL_TURN[unit], exact: FULL_TERMS[unit] });
    const steps: CalculationStep[] = [];
    if (turns !== 0n) {
        const count = String(turns < 0n ? -turns : turns);
        steps.push({
            rule: 'Ganze Umdrehungen weglassen',
            formula: equation(
                row(
                    write(angle),
                    operator(turns < 0n ? ' + ' : ' − '),
                    { type: 'number', text: count },
                    operator(' · '),
                    full,
                ),
                write(principal),
            ),
        });
    }
    const value = functions[name];
    const result = value === null ? text('nicht definiert') : presentFunction(value).main;
    if (quadrant === null) {
        const reason = { rule: 'Der Schenkel liegt auf einer Achse' };
        return [...steps, { ...reason, formula: equation(named(name, write(principal)), result) }];
    }
    const half = write({
        value: FULL_TURN[unit] / 2,
        exact: tidy(quotient(FULL_TERMS[unit], TWO)),
    });
    const written = [
        write(principal),
        row(half, operator(' − '), write(principal)),
        row(write(principal), operator(' − '), half),
        row(full, operator(' − '), write(principal)),
    ][quadrant - 1];
    if (quadrant !== 1 && written !== undefined) {
        steps.push({
            rule: `Bezugswinkel im ${quadrantName(quadrant)}. Quadranten`,
            formula: equation(written, write(reference)),
        });
    }
    const sign = signOf(name, quadrant);
    steps.push({
        rule: `Im ${quadrantName(quadrant)}. Quadranten ist ${name} ${sign > 0 ? 'positiv' : 'negativ'}`,
        formula: equation(
            named(name, write(principal)),
            // Im I. Quadranten ist der Winkel schon sein eigener Bezugswinkel.
            ...(quadrant === 1
                ? []
                : [row(...(sign < 0 ? [operator('−')] : []), named(name, write(reference)))]),
            result,
        ),
    });
    return steps;
}

export function signOf(name: AngleFunction, quadrant: Quadrant): 1 | -1 {
    const sin = SIGNS.sin[quadrant - 1] ?? 1;
    const cos = SIGNS.cos[quadrant - 1] ?? 1;
    if (name === 'sin' || name === 'csc') return sin;
    if (name === 'cos' || name === 'sec') return cos;
    return sin * cos > 0 ? 1 : -1;
}

// --- Worum es im Ausdruck geht -------------------------------------------------------------------

export interface Focus {
    /** Winkel, den der Einheitskreis zeigt; `null`, wenn das Ergebnis selbst der Winkel ist */
    readonly angle: Expression | null;
    readonly name: AngleFunction | null;
    /** Umkehrfunktion an oberster Stelle: arcsin(0.5) */
    readonly inverse: 'cos' | 'sin' | 'tan' | null;
    readonly argument: Expression | null;
    /** Hyperbelfunktionen liefern Zahlen, keine Winkel. */
    readonly isAngle: boolean;
}

const INVERSES: Readonly<Partial<Record<FunctionName, 'cos' | 'sin' | 'tan'>>> = {
    asin: 'sin',
    acos: 'cos',
    atan: 'tan',
};

const isAngleFunction = (name: FunctionName): name is AngleFunction =>
    (ANGLE_FUNCTIONS as readonly string[]).includes(name);

const HYPERBOLIC: ReadonlySet<FunctionName> = new Set([
    'sinh',
    'cosh',
    'tanh',
    'asinh',
    'acosh',
    'atanh',
]);

/** Findet den Winkel, um den es geht: das Argument der ersten Winkelfunktion oder das Ergebnis. */
export function focusOf(expression: Expression): Focus {
    const nothing: Focus = {
        angle: null,
        name: null,
        inverse: null,
        argument: null,
        isAngle: true,
    };
    if (expression.type === 'call') {
        const inverse = INVERSES[expression.name] ?? null;
        const [argument] = expression.values;
        if (inverse !== null && argument !== undefined) return { ...nothing, inverse, argument };
    }
    const calls = partsOf(expression).filter((part) => part.type === 'call');
    for (const { name, values } of calls) {
        const [argument] = values;
        if (argument === undefined || !isAngleFunction(name)) continue;
        return { ...nothing, angle: argument, name, argument };
    }
    return { ...nothing, isAngle: !calls.some(({ name }) => HYPERBOLIC.has(name)) };
}
