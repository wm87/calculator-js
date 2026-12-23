import { CalculatorError } from '../errors.ts';
import { formatNumber } from '../number-format.ts';
import { limitOf, type Location } from './asymptotics.ts';
import { conditionsOf, newConditions, writeConditions } from './conditions.ts';
import { integrateBetween, type DefiniteValue, type ImproperPoint } from './definite.ts';
import { derivativeOf, explainDerivative, type Step } from './differentiate.ts';
import { findAntiderivative, type IntegrationResult, type Obstacle } from './integrate.ts';
import {
    operator,
    parentheses,
    row,
    superscript,
    symbol,
    text,
    toText,
    writeAsFactor,
    writeTerm,
    type Notation,
} from './notation.ts';
import { toFunction, valueOf } from './numeric.ts';
import {
    parseBound,
    parseConstant,
    parseFunction,
    type Bound,
    type ParsedFunction,
} from './parse.ts';
import { simplify } from './simplify.ts';
import {
    isNumber,
    isZero,
    negate,
    product,
    quotient,
    reciprocal,
    replace,
    subtermsOf,
    subtract,
    sum,
    X,
    type SpecialFunctionName,
    type Term,
} from './term.ts';
import { singularPointsIn, TooManyZeros } from './zeros.ts';

/** Zusatzangabe unter dem Ergebnis */
export interface Fact {
    readonly label: string;
    readonly content: Notation;
    /** `proof` kennzeichnet bewiesene Aussagen, `warning` Einschränkungen. */
    readonly tone: 'neutral' | 'proof' | 'warning';
}

export interface Curve {
    readonly label: string;
    readonly term: Term;
    readonly role: 'main' | 'secondary';
}

export interface Graph {
    readonly curves: readonly Curve[];
    readonly from: number;
    readonly to: number;
    /** Eingefärbte Fläche unter der ersten Kurve */
    readonly shaded: { readonly from: number; readonly to: number } | null;
    readonly point: { readonly x: number; readonly y: number } | null;
}

export interface CalculusReport {
    /** Kurzbezeichnung für den Verlauf, etwa `f′` oder `∫` */
    readonly title: string;
    readonly result: Notation;
    readonly facts: readonly Fact[];
    readonly steps: readonly Step[];
    readonly graph: Graph;
    /** Zahlenwert zum Weiterrechnen */
    readonly value: number | null;
}

const PRIMES = ['', '′', '″', '‴'] as const;
export type DerivativeOrder = 1 | 2 | 3;

const DISPLAY_DIGITS = 12;
/** Sichtbarer Bereich, wenn die Aufgabe keinen vorgibt */
const DEFAULT_VIEW = { from: -5, to: 5 };
/** So weit wird nach Sprungstellen der Stammfunktion gesucht. */
const INSPECTED = { from: -10, to: 10 };

const equals = (left: Notation, ...right: readonly Notation[]): Notation =>
    row(left, operator(' = '), ...right);

/** `f′(x)` oder `f′(2)` */
function applied(name: string, argument: Term = X): Notation {
    return row(symbol(name), parentheses(writeTerm(argument)));
}

/** Dezimalzahl mit üblicher Schreibweise großer und kleiner Beträge: 1.5·10⁻⁷ */
export function writeDecimal(value: number, digits = DISPLAY_DIGITS): Notation {
    const [mantissa = '', exponent] = formatNumber(Math.abs(value), digits).split('E');
    const sign = value < 0 && mantissa !== '0' ? [operator('−')] : [];
    const number: Notation = { type: 'number', text: mantissa };
    if (exponent === undefined) return row(...sign, number);
    const size = exponent.replace('+', '').replace('-', '−');
    return row(
        ...sign,
        number,
        operator('·'),
        superscript({ type: 'number', text: '10' }, { type: 'number', text: size }),
    );
}

/** Exakter Wert, bei irrationalen Zahlen zusätzlich dezimal */
function writeValue(exact: Term): Notation {
    if (isNumber(exact) && exact.value.d === 1n) return writeTerm(exact);
    return row(writeTerm(exact), operator(' ≈ '), writeDecimal(valueOf(exact)));
}

function domainFacts({ conditions }: ParsedFunction): Fact[] {
    const content = writeConditions(conditions);
    return content === null ? [] : [{ label: 'Definiert für', content, tone: 'neutral' }];
}

// --- Ableitung -----------------------------------------------------------------------------------

function differentiateRepeatedly(term: Term, order: number): Term[] {
    const derivatives = [term];
    for (let index = 0; index < order; index += 1) {
        derivatives.push(derivativeOf(derivatives[index] ?? term));
    }
    return derivatives;
}

export function reportDerivative(
    source: string,
    order: DerivativeOrder,
    ans: number | null,
): CalculusReport {
    const parsed = parseFunction(source, ans);
    const derivatives = differentiateRepeatedly(parsed.term, order);
    const result = derivatives[order] ?? parsed.term;
    const steps = derivatives.slice(0, order).flatMap((term, index) =>
        explainDerivative(term).map((step) => ({
            ...step,
            rule: order === 1 ? step.rule : `f${PRIMES[index + 1] ?? ''}: ${step.rule}`,
        })),
    );
    const restrictions = writeConditions(newConditions(conditionsOf(result), parsed.conditions));
    return {
        title: `f${PRIMES[order]}`,
        result: equals(applied(`f${PRIMES[order]}`), writeTerm(result)),
        facts: [
            {
                label: 'Funktion',
                content: equals(applied('f'), writeTerm(parsed.term)),
                tone: 'neutral',
            },
            ...domainFacts(parsed),
            ...(restrictions === null
                ? []
                : [
                      {
                          label: `f${PRIMES[order]} zusätzlich nur für`,
                          content: restrictions,
                          tone: 'warning' as const,
                      },
                  ]),
        ],
        steps,
        graph: {
            curves: [
                { label: 'f', term: parsed.term, role: 'main' },
                { label: `f${PRIMES[order]}`, term: result, role: 'secondary' },
            ],
            ...DEFAULT_VIEW,
            shaded: null,
            point: null,
        },
        value: null,
    };
}

// --- Tangente ------------------------------------------------------------------------------------

/** Funktionswert, bei stetig hebbaren Lücken nicht vorhanden */
function evaluateAt(term: Term, position: Term): Term | null {
    try {
        const value = simplify(replace(term, X, position));
        return Number.isFinite(valueOf(value)) ? value : null;
    } catch (error) {
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

type Slope =
    | { readonly type: 'none'; readonly explanation: Notation }
    | { readonly type: 'slope'; readonly value: Term }
    | { readonly type: 'vertical' };

/**
 * Steigung an einer Stelle. Ist die Ableitungsformel dort nicht definiert, entscheiden ihre
 * einseitigen Grenzwerte: Für stetiges f sind sie nach dem Mittelwertsatz die einseitigen
 * Ableitungen.
 */
function slopeAt(derivative: Term, position: Term): Slope {
    const direct = evaluateAt(derivative, position);
    if (direct !== null) return { type: 'slope', value: direct };
    const [left, right] = (['below', 'above'] as const).map((side) =>
        limitOf(derivative, { type: 'point', point: position, side }),
    );
    if (left?.type === 'finite' && right?.type === 'finite') {
        const values = [left.value, right.value].map(simplify);
        const [a, b] = values;
        if (a !== undefined && b !== undefined) {
            if (isZero(simplify(subtract(a, b)))) return { type: 'slope', value: a };
            return {
                type: 'none',
                explanation: row(text('links '), writeTerm(a), text(', rechts '), writeTerm(b)),
            };
        }
    }
    // Am Rand des Definitionsbereichs zählt nur die Seite, auf der f erklärt ist.
    const signs = [left, right]
        .filter((side) => side?.type !== 'undefined')
        .map((side) => (side?.type === 'infinite' ? side.sign : 0));
    const [first] = signs;
    if (first !== undefined && first !== 0 && signs.every((sign) => sign === first)) {
        return { type: 'vertical' };
    }
    return { type: 'none', explanation: text('kein einheitlicher Grenzwert von f′') };
}

export function reportTangent(
    source: string,
    position: string,
    ans: number | null,
): CalculusReport {
    const parsed = parseFunction(source, ans);
    const x0 = parseConstant(position, 'Die Stelle x₀', ans);
    const height = evaluateAt(parsed.term, x0);
    if (height === null) {
        throw new CalculatorError(
            'domain',
            `f ist an der Stelle ${toText(writeTerm(x0))} nicht definiert`,
        );
    }
    const derivative = derivativeOf(parsed.term);
    const slope = slopeAt(derivative, x0);
    const [x, y] = [valueOf(x0), valueOf(height)];
    const base = {
        title: 'Tangente',
        steps: explainDerivative(parsed.term),
        value: null,
    };
    const graph = {
        from: x - 4,
        to: x + 4,
        shaded: null,
        point: { x, y },
        curves: [{ label: 'f', term: parsed.term, role: 'main' as const }],
    };
    const place: Fact = {
        label: 'Berührpunkt',
        content: row(
            symbol('P'),
            parentheses(row(writeTerm(x0), operator(' | '), writeTerm(height))),
        ),
        tone: 'neutral',
    };
    if (slope.type === 'none') {
        return {
            ...base,
            result: row(
                symbol('f'),
                text(' ist bei '),
                equals(writeTerm(X), writeTerm(x0)),
                text(' nicht differenzierbar'),
            ),
            facts: [
                place,
                { label: 'Einseitige Ableitungen', content: slope.explanation, tone: 'warning' },
            ],
            graph,
        };
    }
    if (slope.type === 'vertical') {
        return {
            ...base,
            result: row(text('Senkrechte Tangente '), equals(writeTerm(X), writeTerm(x0))),
            facts: [
                place,
                {
                    label: 'Steigung',
                    content: text('f′ wächst dort über alle Grenzen'),
                    tone: 'warning',
                },
            ],
            graph,
        };
    }

    const m = slope.value;
    const tangent = simplify(sum(product(m, X), subtract(height, product(m, x0))));
    const normal: Notation = isZero(m)
        ? equals(writeTerm(X), writeTerm(x0))
        : equals(
              symbol('y'),
              writeTerm(
                  simplify(sum(product(negate(reciprocal(m)), X), sum(height, quotient(x0, m)))),
              ),
          );
    const angle = (Math.atan(valueOf(m)) * 180) / Math.PI;
    return {
        ...base,
        result: equals(symbol('y'), writeTerm(tangent)),
        facts: [
            place,
            {
                label: 'Steigung',
                content: equals(applied('f′', x0), writeValue(m)),
                tone: 'neutral',
            },
            {
                label: 'Steigungswinkel',
                content: row(writeDecimal(angle, 6), text('°')),
                tone: 'neutral',
            },
            { label: 'Normale', content: normal, tone: 'neutral' },
        ],
        graph: {
            ...graph,
            curves: [...graph.curves, { label: 'Tangente', term: tangent, role: 'secondary' }],
        },
        value: valueOf(m),
    };
}

// --- Stammfunktion -------------------------------------------------------------------------------

const VARIABLE_T = symbol('t');

/** Definierende Integrale der nicht elementaren Funktionen */
function defineSpecial(name: SpecialFunctionName): Notation {
    const integral = (from: Notation, to: Notation, body: Notation): Notation =>
        row({ type: 'integral', from, to }, body, operator(' d'), VARIABLE_T);
    const over = (numerator: Notation, denominator: Notation): Notation => ({
        type: 'fraction',
        numerator,
        denominator,
    });
    const zero: Notation = { type: 'number', text: '0' };
    const two: Notation = { type: 'number', text: '2' };
    const x = writeTerm(X);
    const square = superscript(VARIABLE_T, two);
    const wave = (label: string, argument: Notation): Notation =>
        row({ type: 'function', name: label }, parentheses(argument));
    const gaussian = (sign: string): Notation =>
        row(
            over(two, { type: 'root', radicand: symbol('π'), index: 2 }),
            integral(
                zero,
                x,
                superscript(symbol('e'), sign === '' ? square : row(operator(sign), square)),
            ),
        );
    const quarter = over(row(symbol('π'), square), two);
    const body: Record<SpecialFunctionName, Notation> = {
        erf: gaussian('−'),
        erfi: gaussian(''),
        Si: integral(zero, x, over(wave('sin', VARIABLE_T), VARIABLE_T)),
        Ci: row(operator('−'), integral(x, symbol('∞'), over(wave('cos', VARIABLE_T), VARIABLE_T))),
        Ei: integral(
            row(operator('−'), symbol('∞')),
            x,
            over(superscript(symbol('e'), VARIABLE_T), VARIABLE_T),
        ),
        S: integral(zero, x, wave('sin', quarter)),
        C: integral(zero, x, wave('cos', quarter)),
    };
    return equals(row({ type: 'function', name }, parentheses(x)), body[name]);
}

const SPECIAL_LABELS: Readonly<Record<SpecialFunctionName, string>> = {
    erf: 'Fehlerfunktion',
    erfi: 'Imaginäre Fehlerfunktion',
    Si: 'Integralsinus',
    Ci: 'Integralkosinus',
    Ei: 'Integralexponentialfunktion',
    S: 'Fresnel-Integral S',
    C: 'Fresnel-Integral C',
};

function specialFacts(term: Term): Fact[] {
    const names = new Set(
        subtermsOf(term).flatMap((part) =>
            part.type === 'function' && part.name in SPECIAL_LABELS
                ? [part.name as SpecialFunctionName]
                : [],
        ),
    );
    return [...names].map((name) => ({
        label: SPECIAL_LABELS[name],
        content: defineSpecial(name),
        tone: 'neutral',
    }));
}

const OBSTACLES: Readonly<Record<Obstacle, string>> = {
    liouville:
        'Nach dem Satz von Liouville gibt es keine elementare Stammfunktion: S′ + S·Q′ = P hat keine Polynomlösung S.',
    chebyshev:
        'Nach dem Satz von Tschebyscheff gibt es keine elementare Stammfunktion: Für x^m·(a + b·x^n)^p ist weder p noch (m+1)/n noch p + (m+1)/n ganz.',
    'algebraic-roots':
        'Es gibt eine elementare Stammfunktion. Sie braucht aber die Nullstellen des Nenners, und die haben hier keine einfache Darstellung mit Wurzeln.',
};
const NO_METHOD =
    'Keines der Verfahren führt zum Ziel. Das beweist nicht, dass es keine Stammfunktion gibt.';

function writeIndefinite(term: Term): Notation {
    return row({ type: 'integral' }, writeAsFactor(term), operator(' d'), writeTerm(X));
}

/** Stellen, an denen F springt, obwohl f dort glatt ist */
function findJump(integrand: Term, antiderivative: Term): number | null {
    try {
        const smooth = singularPointsIn(integrand, INSPECTED).map(({ value }) => value);
        const F = toFunction(antiderivative);
        const jump = singularPointsIn(antiderivative, INSPECTED).find(({ value }) => {
            const isOwn = smooth.every((other) => Math.abs(other - value) > 1e-6);
            const difference = Math.abs(F(value + 1e-7) - F(value - 1e-7));
            return isOwn && difference > 1e-3;
        });
        return jump?.value ?? null;
    } catch (error) {
        if (error instanceof TooManyZeros) return null;
        throw error;
    }
}

function antiderivativeFacts(parsed: ParsedFunction, result: IntegrationResult): Fact[] {
    if (result.type === 'unknown') {
        return [
            {
                label: result.obstacle === null ? 'Nicht gefunden' : 'Bewiesen',
                content: text(result.obstacle === null ? NO_METHOD : OBSTACLES[result.obstacle]),
                tone: result.obstacle === null ? 'warning' : 'proof',
            },
            {
                label: 'Hinweis',
                content: text('Bestimmte Integrale berechnet ∫ von a bis b trotzdem.'),
                tone: 'neutral',
            },
        ];
    }
    const { term, proof, isElementary } = result.antiderivative;
    const facts: Fact[] = [
        {
            label: 'Probe',
            content:
                proof === 'proven'
                    ? text('F′(x) = f(x), durch Ableiten symbolisch bewiesen')
                    : text('F′(x) = f(x), durch Ableiten an vielen Stellen bestätigt'),
            tone: proof === 'proven' ? 'proof' : 'neutral',
        },
    ];
    if (!isElementary) {
        facts.push(...specialFacts(term), {
            label: 'Nicht elementar',
            content: text(
                'Diese Funktion lässt sich nach dem Satz von Liouville nicht durch elementare Funktionen ausdrücken.',
            ),
            tone: 'proof',
        });
    }
    const jump = findJump(parsed.term, term);
    if (jump !== null) {
        facts.push({
            label: 'Achtung',
            content: row(
                text('F springt zum Beispiel bei '),
                writeTerm(X),
                operator(' ≈ '),
                writeDecimal(jump, 6),
                text('. Dort muss C angepasst werden.'),
            ),
            tone: 'warning',
        });
    }
    return facts;
}

/** Bei Definitionslücken darf die Konstante auf jedem Teilintervall anders sein. */
function constantFact(parsed: ParsedFunction): Fact[] {
    const hasGaps = parsed.conditions.some(({ kind }) => kind === 'nonzero');
    return hasGaps
        ? [
              {
                  label: 'Konstante',
                  content: text(
                      'C darf auf jedem Teilintervall des Definitionsbereichs anders sein.',
                  ),
                  tone: 'neutral',
              },
          ]
        : [];
}

export function reportAntiderivative(source: string, ans: number | null): CalculusReport {
    const parsed = parseFunction(source, ans);
    const found = findAntiderivative(parsed.term);
    const antiderivative = found.type === 'found' ? found.antiderivative : null;
    return {
        title: '∫',
        result:
            antiderivative === null
                ? equals(writeIndefinite(parsed.term), text('nicht geschlossen darstellbar'))
                : equals(
                      writeIndefinite(parsed.term),
                      writeTerm(antiderivative.term),
                      operator(' + '),
                      symbol('C'),
                  ),
        facts: [
            ...antiderivativeFacts(parsed, found),
            ...domainFacts(parsed),
            ...(antiderivative === null ? [] : constantFact(parsed)),
        ],
        steps: antiderivative?.steps ?? [],
        graph: {
            curves: [
                { label: 'f', term: parsed.term, role: 'main' },
                ...(antiderivative === null
                    ? []
                    : [{ label: 'F', term: antiderivative.term, role: 'secondary' as const }]),
            ],
            ...DEFAULT_VIEW,
            shaded: null,
            point: null,
        },
        value: null,
    };
}

// --- Bestimmtes Integral -------------------------------------------------------------------------

function writeBound(bound: Bound): Notation {
    if (bound === '∞') return symbol('∞');
    return bound === '-∞' ? row(operator('−'), symbol('∞')) : writeTerm(bound);
}

function writeApproach(location: Location): Notation {
    if (location.type === 'infinity') {
        return row(writeTerm(X), operator(' → '), writeBound(location.sign > 0 ? '∞' : '-∞'));
    }
    const { point, side } = location;
    return row(
        writeTerm(X),
        operator(' → '),
        superscript(writeAsFactor(point), operator(side === 'above' ? '+' : '−')),
    );
}

function writeBehaviour({ location, leading }: ImproperPoint): Notation {
    return leading === null
        ? row(text('für '), writeApproach(location))
        : row(
              applied('f'),
              operator(' ~ '),
              writeTerm(leading),
              text(' für '),
              writeApproach(location),
          );
}

/** Ziffern, die für alle Zahlen zwischen den Grenzen gelten, und die Grenzen selbst */
function writeEnclosure({ low, high }: { readonly low: number; readonly high: number }): Notation {
    const digits = 16;
    return row(
        writeDecimal(low, digits),
        operator(' ≤ '),
        symbol('I'),
        operator(' ≤ '),
        writeDecimal(high, digits),
    );
}

function valueFacts(result: DefiniteValue): Fact[] {
    const { exact, enclosure, error, improper, area } = result;
    const facts: Fact[] = [];
    if (enclosure !== null && enclosure.low < enclosure.high) {
        facts.push({
            label: 'Bewiesene Einschließung',
            content: writeEnclosure(enclosure),
            tone: 'proof',
        });
    }
    if (exact === null) {
        facts.push({
            label: 'Exakter Wert',
            content: text('keine geschlossene Form gefunden'),
            tone: 'neutral',
        });
    }
    if (error !== null) {
        facts.push({
            label: 'Geschätzter Fehler',
            content: row(operator('± '), writeDecimal(error, 2)),
            tone: 'neutral',
        });
    }
    for (const point of improper) {
        facts.push({
            label: 'Uneigentlich, konvergiert',
            content: writeBehaviour(point),
            tone: point.leading === null ? 'neutral' : 'proof',
        });
    }
    if (area !== null) {
        facts.push({
            label: 'Fläche zwischen Graph und x-Achse',
            content: writeDecimal(area),
            tone: 'neutral',
        });
    }
    return facts;
}

/** [F(x)] mit den Grenzen */
function writeEvaluation(antiderivative: Term, lower: Bound, upper: Bound): Notation {
    return {
        type: 'script',
        base: { type: 'fenced', kind: 'square', body: writeTerm(antiderivative) },
        subscript: writeBound(lower),
        superscript: writeBound(upper),
    };
}

function viewOf(lower: number, upper: number): { from: number; to: number } {
    const [a, b] = [Math.min(lower, upper), Math.max(lower, upper)];
    const from = Number.isFinite(a) ? a : Math.min(-6, Number.isFinite(b) ? b - 8 : -6);
    const to = Number.isFinite(b) ? b : Math.max(6, from + 8);
    const margin = Math.max(0.5, 0.2 * (to - from));
    return { from: from - margin, to: to + margin };
}

const numericBound = (bound: Bound): number =>
    bound === '∞' ? Infinity : bound === '-∞' ? -Infinity : valueOf(bound);

/** Es werden nur so viele Stellen gezeigt, wie der geschätzte Fehler zulässt. */
function reliableDigits(value: number, error: number | null): number {
    if (error === null || error === 0) return DISPLAY_DIGITS;
    const digits = Math.floor(Math.log10(Math.abs(value) / error));
    return Math.min(DISPLAY_DIGITS, Math.max(1, digits));
}

export function reportIntegral(
    source: string,
    from: string,
    to: string,
    ans: number | null,
): CalculusReport {
    const parsed = parseFunction(source, ans);
    const lower = parseBound(from, 'Die untere Grenze', ans);
    const upper = parseBound(to, 'Die obere Grenze', ans);
    const found = findAntiderivative(parsed.term);
    const antiderivative = found.type === 'found' ? found.antiderivative : null;
    const result = integrateBetween(parsed.term, lower, upper, antiderivative?.term ?? null);

    const integral = row(
        { type: 'integral', from: writeBound(lower), to: writeBound(upper) },
        writeAsFactor(parsed.term),
        operator(' d'),
        writeTerm(X),
    );
    const [a, b] = [numericBound(lower), numericBound(upper)];
    const view = viewOf(a, b);
    const graph: Graph = {
        curves: [{ label: 'f', term: parsed.term, role: 'main' }],
        ...view,
        shaded: {
            from: Math.max(view.from, Math.min(a, b)),
            to: Math.min(view.to, Math.max(a, b)),
        },
        point: null,
    };

    switch (result.type) {
        case 'undefined':
            throw new CalculatorError(
                'domain',
                `f ist zwischen den Grenzen nicht überall definiert, zum Beispiel nicht bei x = ${toText(writeDecimal(result.at, 4))}`,
            );
        case 'undecided':
            throw new CalculatorError(
                'domain',
                'Ob dieses Integral konvergiert, lässt sich mit den vorhandenen Verfahren nicht entscheiden',
            );
        case 'divergent': {
            const infinite =
                result.sign === null
                    ? text('divergent')
                    : row(
                          operator(result.sign > 0 ? '+' : '−'),
                          symbol('∞'),
                          text('  (divergent)'),
                      );
            return {
                title: '∫ₐᵇ',
                result: equals(integral, infinite),
                facts: [
                    {
                        label: 'Divergent, denn',
                        content: writeBehaviour(result.point),
                        tone: 'proof',
                    },
                    ...(result.principalValue === null
                        ? []
                        : [
                              {
                                  label: 'Cauchy-Hauptwert',
                                  content: writeValue(result.principalValue),
                                  tone: 'neutral' as const,
                              },
                          ]),
                ],
                steps: antiderivative?.steps ?? [],
                graph,
                value: null,
            };
        }
        case 'value': {
            const { exact, value, error } = result;
            const written = exact === null ? [] : [operator(' = '), writeTerm(exact)];
            const isPlain = exact !== null && isNumber(exact) && exact.value.d === 1n;
            const steps = [...(antiderivative?.steps ?? [])];
            if (exact !== null && antiderivative !== null) {
                steps.push({
                    rule: 'Hauptsatz: Grenzen einsetzen',
                    formula: equals(
                        integral,
                        writeEvaluation(antiderivative.term, lower, upper),
                        operator(' = '),
                        writeTerm(exact),
                    ),
                });
            }
            return {
                title: '∫ₐᵇ',
                result: row(
                    integral,
                    ...written,
                    ...(isPlain
                        ? []
                        : [operator(' ≈ '), writeDecimal(value, reliableDigits(value, error))]),
                ),
                facts: [
                    ...(antiderivative === null
                        ? []
                        : [
                              {
                                  label: 'Stammfunktion',
                                  content: equals(applied('F'), writeTerm(antiderivative.term)),
                                  tone: 'neutral' as const,
                              },
                          ]),
                    ...valueFacts(result),
                ],
                steps: exact === null ? [] : steps,
                graph,
                value,
            };
        }
    }
}
