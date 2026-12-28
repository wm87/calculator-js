import { limitOf } from '../asymptotics.ts';
import type { Domain } from '../existence.ts';
import { findAntiderivative, type IntegrationResult, type Obstacle } from '../integrate.ts';
import {
    operator,
    parentheses,
    row,
    superscript,
    symbol,
    text,
    writeAsFactor,
    writeTerm,
    type Notation,
} from '../notation.ts';
import { toFunction } from '../numeric.ts';
import { parseFunction, type ParsedFunction } from '../parse.ts';
import { certainSign } from '../precise.ts';
import { isScattered } from '../slope.ts';
import { subtermsOf, subtract, X, type SpecialFunctionName, type Term } from '../term.ts';
import { fromTerm, insert, type Value } from '../value.ts';
import { singularPointsIn, TooManyZeros, type Zero } from '../zeros.ts';
import {
    applied,
    describeScattered,
    domainFacts,
    equals,
    INSPECTED,
    requireDomain,
    WHERE_CONTINUED,
    WIDE,
    withinReport,
    writeDecimal,
    type CalculusReport,
    type Curve,
    type Fact,
} from './report.ts';

/** Stammfunktionen mit Probe, Sprungstellen und Konstante */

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
    const gaussian = (sign: '' | '−'): Notation =>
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
        'Es gibt eine elementare Stammfunktion. Vor ihren Logarithmen stehen nach dem Satz von Rothstein und Trager die Residuen an den Nullstellen des Nenners, darunter, von einem konstanten Faktor abgesehen, Nullstellen eines über ℚ unzerlegbaren Polynoms vom Grad 3 oder höher. Dafür hat ANA hier kein Verfahren.',
};
const NO_METHOD =
    'Keines der Verfahren führt zum Ziel. Das beweist nicht, dass es keine Stammfunktion gibt.';

function writeIndefinite(term: Term): Notation {
    return row({ type: 'integral' }, writeAsFactor(term), operator(' d'), writeTerm(X));
}

/** Kritische Stellen, in einem weiten Bereich gesucht; bei Tausenden genügt der sichtbare. */
function criticalPointsOf(term: Term): readonly Zero[] {
    for (const interval of [WIDE, INSPECTED]) {
        try {
            return singularPointsIn(term, interval);
        } catch (error) {
            if (!(error instanceof TooManyZeros)) throw error;
        }
    }
    return [];
}

/** Sprung F(s⁺) − F(s⁻) und der linksseitige Grenzwert; `null`, wenn sie sich nicht finden lassen */
function stepAt(
    antiderivative: Term,
    point: Term,
): { readonly left: Term; readonly sign: -1 | 0 | 1 } | null {
    const [left, right] = (['below', 'above'] as const).map((side) =>
        limitOf(antiderivative, { type: 'point', point, side }),
    );
    if (left?.type !== 'finite' || right?.type !== 'finite') return null;
    const sign = certainSign(subtract(right.value, left.value));
    return sign === null ? null : { left: left.value, sign };
}

interface Filled {
    readonly point: Term;
    readonly value: Term;
}

/** Stellen wie der Knick von e^(−|x|): f ist dort definiert, die Formel für F ergibt aber 0/0. */
function filledGaps(integrand: Term, antiderivative: Term): readonly Filled[] {
    return criticalPointsOf(antiderivative).flatMap(({ exact: point }): Filled[] => {
        if (point === null || insert(antiderivative, point) !== null) return [];
        if (insert(integrand, point) === null) return [];
        const step = stepAt(antiderivative, point);
        return step?.sign === 0 ? [{ point, value: step.left }] : [];
    });
}

const filledFact = ({ point, value }: Filled): Fact => ({
    label: 'Stetig ergänzt',
    content: row(equals(applied('F', point), writeTerm(value)), text(WHERE_CONTINUED)),
    tone: 'neutral',
});

/** Abstand der Proben links und rechts einer Stelle */
const BESIDE = 1e-7;

/**
 * Ob F an einer nur numerisch bekannten Stelle springt. Ohne Sprung wächst F zwischen den Proben
 * nur um ∫ f dx; daran gemessen spielt ein konstanter Faktor keine Rolle.
 */
function jumpsNear(integrand: Term, antiderivative: Term, value: number): boolean {
    const [f, F] = [toFunction(integrand), toFunction(antiderivative)];
    const [left, right] = [value - BESIDE, value + BESIDE];
    const growth = BESIDE * (Math.abs(f(left)) + Math.abs(f(right)));
    const rounding = 1e-9 * (Math.abs(F(left)) + Math.abs(F(right)));
    return Math.abs(F(right) - F(left)) > 1000 * growth + rounding;
}

/** Stellen, an denen F springt, obwohl f dort glatt ist */
function findJump(integrand: Term, antiderivative: Term, filled: readonly Filled[]): number | null {
    try {
        // Die ergänzten Stellen sind bewiesen stetig, und an den eigenen von f darf F springen.
        const known = [
            ...singularPointsIn(integrand, INSPECTED),
            ...filled.map(({ point }) => fromTerm(point)),
        ];
        const jump = singularPointsIn(antiderivative, INSPECTED).find(({ value, exact }) => {
            if (known.some((other) => Math.abs(other.value - value) < 1e-6)) return false;
            const step = exact === null ? null : stepAt(antiderivative, exact);
            return step === null ? jumpsNear(integrand, antiderivative, value) : step.sign !== 0;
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
    const { term, proof, isNonElementary } = result.antiderivative;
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
    facts.push(...specialFacts(term));
    if (isNonElementary) {
        facts.push({
            label: 'Nicht elementar',
            content: text(
                'Diese Funktion lässt sich nach dem Satz von Liouville nicht durch elementare Funktionen ausdrücken.',
            ),
            tone: 'proof',
        });
    }
    const filled = filledGaps(parsed.term, term);
    facts.push(...filled.map(filledFact));
    const jump = findJump(parsed.term, term, filled);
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

/** Besteht der Definitionsbereich aus mehreren Stücken, darf die Konstante auf jedem anders sein. */
function constantFacts(domain: Domain | null): Fact[] {
    const pieces = domain?.parts.filter(({ from, to }) => from < to) ?? [];
    return pieces.length > 1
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

/** Was statt einer Stammfunktion im Ergebnis steht; die Begründung folgt darunter. */
const OUTCOMES: Readonly<Record<Obstacle, string>> = {
    liouville: 'nicht elementar darstellbar',
    chebyshev: 'nicht elementar darstellbar',
    'algebraic-roots': 'elementar, aber hier ohne Formel',
};

export const reportAntiderivative = (source: string, ans: Value | null): CalculusReport =>
    withinReport([source], ans, () => describeAntiderivative(parseFunction(source, ans)));

function describeAntiderivative(parsed: ParsedFunction): CalculusReport {
    const { term, conditions } = parsed;
    const domain = requireDomain(parsed);
    if (isScattered(conditions, domain)) {
        return describeScattered('∫', 'f hat keine Stammfunktion', parsed, domain);
    }
    const found = findAntiderivative(term);
    const curve: Curve = { label: 'f', term, conditions, role: 'main' };
    const base = { title: '∫', value: null };
    if (found.type === 'unknown') {
        const { obstacle } = found;
        const outcome = text(
            obstacle === null ? 'keine Stammfunktion gefunden' : OUTCOMES[obstacle],
        );
        return {
            ...base,
            result: row(writeIndefinite(term), text(': '), outcome),
            summary: outcome,
            facts: [...antiderivativeFacts(parsed, found), ...domainFacts(conditions)],
            steps: [],
            graph: { curves: [curve], subject: { type: 'function', domain } },
        };
    }
    const { antiderivative } = found;
    const written = [writeTerm(antiderivative.term), operator(' + '), symbol('C')];
    return {
        ...base,
        result: equals(writeIndefinite(term), ...written),
        summary: row(operator(' = '), ...written),
        facts: [
            ...antiderivativeFacts(parsed, found),
            ...domainFacts(conditions),
            ...constantFacts(domain),
        ],
        steps: antiderivative.steps,
        graph: {
            curves: [
                curve,
                { label: 'F', term: antiderivative.term, conditions, role: 'secondary' },
            ],
            subject: { type: 'function', domain },
        },
    };
}
