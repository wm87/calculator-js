import { CalculatorError } from '../../errors.ts';
import { isExactWith } from '../../exact/decimal.ts';
import { absolute, type Rational } from '../../exact/rational.ts';
import type { Limit, Side } from '../asymptotics.ts';
import { explainDerivative } from '../differentiate.ts';
import { isDefinedAt } from '../existence.ts';
import {
    operator,
    parentheses,
    row,
    symbol,
    text,
    toText,
    writeRational,
    writeTerm,
    type Notation,
} from '../notation.ts';
import { parseConstant, parseFunction, type ParsedFunction } from '../parse.ts';
import { preciseDecimal, undecidable } from '../precise.ts';
import { simplify } from '../simplify.ts';
import { evaluateAt, slopeAt, type Slope } from '../slope.ts';
import {
    call,
    integer,
    isNumber,
    isZero,
    negate,
    PI,
    product,
    quotient,
    reciprocal,
    subtract,
    sum,
    X,
    ZERO,
    type Term,
} from '../term.ts';
import { fromTerm, type Value } from '../value.ts';
import { differentiateRepeatedly } from './derivative.ts';
import {
    applied,
    DISPLAY_DIGITS,
    equals,
    isReadable,
    withinReport,
    writeApproach,
    writeApproximation,
    writeInfinity,
    writePlace,
    writeResult,
    type CalculusReport,
    type Curve,
    type Fact,
} from './report.ts';

/** Tangente und Normale, auch an Knicken und senkrechten Stellen */

/** Funktionswert an einer Stelle, die auch die Bedingungen der Eingabe erfüllt */
function heightAt({ term, conditions }: ParsedFunction, x0: Term): Term {
    const isDefined = isDefinedAt(conditions, { value: fromTerm(x0).value, exact: x0 });
    if (isDefined === null) throw undecidable();
    const place = toText(writeTerm(x0));
    if (!isDefined) {
        throw new CalculatorError('domain', `f ist an der Stelle ${place} nicht definiert`);
    }
    const height = evaluateAt('f', term, x0);
    if (height !== null) return height;
    // Aus √(x²·(x − 1)) wird |x|·√(x − 1), und dem sieht man f(0) = 0 nicht mehr an.
    throw new CalculatorError(
        'undecided',
        `Der Wert von f an der Stelle ${place} lässt sich nicht bestimmen`,
    );
}

function writeLimit(limit: Limit): Notation {
    if (limit.type === 'finite') return writeTerm(limit.value);
    return limit.type === 'infinite' ? writeInfinity(limit.sign) : text('unbekannt');
}

type Steep = Exclude<Slope, { readonly type: 'finite' }>;

/** Ergebnis und Begründung, wo es keine Tangente mit einer endlichen Steigung gibt */
function describeSteep(slope: Steep, x0: Term): readonly [result: Notation, reason: Fact] {
    const kink = row(
        symbol('f'),
        text(' ist bei '),
        writePlace(x0),
        text(' nicht differenzierbar'),
    );
    switch (slope.type) {
        case 'infinite': {
            const { sign, side } = slope;
            const approach =
                side === null
                    ? row(writeTerm(X), operator(' → '), writeTerm(x0))
                    : writeApproach({ type: 'point', point: x0, side });
            const content = row(
                applied('f′'),
                operator(' → '),
                writeInfinity(sign),
                text(' für '),
                approach,
            );
            return [
                row(text('Senkrechte Tangente '), writePlace(x0)),
                { label: 'Steigung', content, tone: 'warning' },
            ];
        }
        case 'different': {
            const { below, above } = slope;
            const content = row(
                text('links '),
                writeLimit(below),
                text(', rechts '),
                writeLimit(above),
            );
            return [kink, { label: 'Einseitige Ableitungen', content, tone: 'warning' }];
        }
        case 'isolated':
            return [
                kink,
                {
                    label: 'Grund',
                    content: text('f ist in der Umgebung nur an dieser Stelle definiert'),
                    tone: 'warning',
                },
            ];
        case 'unknown':
            return [
                row(text('Steigung bei '), writePlace(x0), text(' nicht bestimmbar')),
                {
                    label: 'Grund',
                    content: text(
                        'Die Formel für f′ ist dort nicht definiert, und ein Grenzwert von f′ wurde nicht gefunden.',
                    ),
                    tone: 'warning',
                },
            ];
    }
}

/** Näherung eines Werts, der Hunderte von Ziffern hätte; `null`, wenn er exakt dastehen kann */
const roundLong = (exact: Term): Notation | null =>
    isReadable(exact) ? null : writeApproximation(exact);

/** `P(3 | 9)`, aber `≈ P(5 | 9.46739978575)`, sobald eine Koordinate gerundet ist */
function writePoint(coordinates: readonly [x: Term, y: Term]): Notation {
    const rounded = coordinates.map(roundLong);
    const [x, y] = coordinates.map((exact, index) => rounded[index] ?? writeTerm(exact));
    const point = parentheses(row(...(x && y ? [x, operator(' | '), y] : [])));
    const isExact = rounded.every((written) => written === null);
    return row(...(isExact ? [] : [operator('≈ ')]), symbol('P'), point);
}

/** y = m·x + b; statt sehr langer Zahlen stehen dort gerundete. */
function writeLine(slope: Term, offset: Term): Notation {
    const line = simplify(sum(product(slope, X), offset));
    const [m, b] = [slope, offset].map((part) => preciseDecimal(part, DISPLAY_DIGITS));
    if (isReadable(line) || !m || !b) return equals(symbol('y'), writeTerm(line));
    const size = ({ n, d }: Rational): Notation =>
        writeRational({ n: absolute(n), d }, DISPLAY_DIGITS);
    const isPlain = absolute(m.n) === m.d;
    const factor = isPlain ? [] : [size(m), { type: 'times', isTight: false } as const];
    const summands = [
        { sign: m.n, written: row(...factor, writeTerm(X)) },
        { sign: b.n, written: size(b) },
    ].filter(({ sign }) => sign !== 0n);
    // Wie überall steht ein positiver Summand vorn.
    const sorted = summands.sort((p, q) => Number(p.sign < 0n) - Number(q.sign < 0n));
    const items = sorted.flatMap(({ sign, written }, index): Notation[] => {
        const isMinus = sign < 0n;
        if (index === 0) return isMinus ? [operator('−'), written] : [written];
        return [operator(isMinus ? ' − ' : ' + '), written];
    });
    return row(symbol('y'), operator(' ≈ '), ...items);
}

/** Steigungswinkel in Grad; exakt nur, wenn der Arkustangens ein Bruchteil von π ist */
function writeAngle(slope: Term): Notation {
    const degrees = simplify(product(integer(180), reciprocal(PI), call('atan', slope)));
    const isExact = isNumber(degrees) && isExactWith(degrees.value, 6);
    const written = writeApproximation(degrees, 6) ?? text('nicht bestimmbar');
    return row(...(isExact ? [] : [operator('≈ ')]), written, text('°'));
}

function edgeFacts(side: Side | null): Fact[] {
    if (side === null) return [];
    const content = text(
        `Am Rand des Definitionsbereichs: f ist nur ${side === 'above' ? 'rechts' : 'links'} davon definiert`,
    );
    return [{ label: 'Einseitige Tangente', content, tone: 'neutral' }];
}

export const reportTangent = (
    source: string,
    position: string,
    ans: Value | null,
): CalculusReport =>
    withinReport([source, position], ans, () =>
        describeTangent(parseFunction(source, ans), parseConstant(position, 'Die Stelle x₀', ans)),
    );

function describeTangent(parsed: ParsedFunction, x0: Term): CalculusReport {
    const { term, conditions } = parsed;
    const height = heightAt(parsed, x0);
    const [, derivative = ZERO] = differentiateRepeatedly(term, 1);
    const slope = slopeAt(derivative, conditions, x0);
    const [x, y] = [fromTerm(x0).value, fromTerm(height).value];
    const curve: Curve = { label: 'f', term, conditions, role: 'main' };
    const subject = { type: 'tangent', x, y, isVertical: slope.type === 'infinite' } as const;
    const base = { title: 'Tangente', steps: explainDerivative(term) };
    const place: Fact = {
        label: 'Berührpunkt',
        content: writePoint([x0, height]),
        tone: 'neutral',
    };
    if (slope.type !== 'finite') {
        const [result, reason] = describeSteep(slope, x0);
        return {
            ...base,
            result,
            summary: result,
            facts: [place, reason, ...(slope.type === 'infinite' ? edgeFacts(slope.side) : [])],
            graph: { curves: [curve], subject },
            value: null,
        };
    }

    const m = slope.value;
    const offset = subtract(height, product(m, x0));
    const tangent = simplify(sum(product(m, X), offset));
    const normal = isZero(m)
        ? writePlace(x0)
        : writeLine(negate(reciprocal(m)), sum(height, quotient(x0, m)));
    const steepness = fromTerm(m).value;
    if (Number.isNaN(steepness)) throw undecidable();
    const result = writeLine(m, offset);
    return {
        ...base,
        result,
        summary: result,
        facts: [
            place,
            {
                label: 'Steigung',
                content: row(applied('f′', x0), ...writeResult(m)),
                tone: 'neutral',
            },
            { label: 'Steigungswinkel', content: writeAngle(m), tone: 'neutral' },
            ...edgeFacts(slope.side),
            { label: 'Normale', content: normal, tone: 'neutral' },
        ],
        graph: {
            curves: [
                curve,
                { label: 'Tangente', term: tangent, conditions: [], role: 'secondary' },
            ],
            subject,
        },
        value: { value: steepness, exact: m },
    };
}
