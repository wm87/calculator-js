import { writeConditions } from '../calculus/conditions.ts';
import {
    operator,
    parentheses,
    row,
    subscript,
    symbol,
    text,
    toText,
    writeTerm,
    type Notation,
} from '../calculus/notation.ts';
import { writeDecimal } from '../calculus/reports.ts';
import { isNumber, X } from '../calculus/term.ts';
import type { Discussion, Edge, Extremum, Intersection, Singularity, Value } from './discussion.ts';
import type { PlotFunction } from './plot-function.ts';

/** Eine Aussage der Kurvendiskussion */
export interface ReportRow {
    /** Kürzel wie N, H oder T; `null` bei Eigenschaften des ganzen Verlaufs */
    readonly badge: string | null;
    readonly label: string;
    readonly content: Notation;
    /** Dezimalwerte, wenn der Inhalt exakt ist */
    readonly approximation: Notation | null;
    readonly note: string;
    /** Stelle zum Ansteuern im Graphen */
    readonly x: number | null;
    readonly tone: 'neutral' | 'proof' | 'warning';
}

export interface ReportSection {
    readonly title: string;
    readonly rows: readonly ReportRow[];
    /** Aussage, wenn es keine Einträge gibt */
    readonly empty: string;
}

const DIGITS = 6;
const MULTIPLICITIES = ['', 'einfach', 'doppelt', 'dreifach', 'vierfach'] as const;
const INFINITY = symbol('∞');
const TRENDS = { rising: 'steigt', falling: 'fällt', constant: 'ist konstant' } as const;
const BENDS = {
    convex: 'linksgekrümmt (konvex)',
    concave: 'rechtsgekrümmt (konkav)',
    straight: 'nicht gekrümmt',
} as const;

const statement = (
    label: string,
    content: Notation | string,
    tone: ReportRow['tone'] = 'neutral',
): ReportRow => ({
    badge: null,
    label,
    content: typeof content === 'string' ? text(content) : content,
    approximation: null,
    note: '',
    x: null,
    tone,
});

const isPlain = ({ exact }: Value): boolean =>
    exact === null || (isNumber(exact) && exact.value.d === 1n);

function writeValue({ value, exact }: Value): Notation {
    return exact === null ? writeDecimal(value, DIGITS) : writeTerm(exact);
}

const interval = (from: Notation, to: Notation, open = '(', close = ')'): Notation =>
    row(operator(open), from, operator('; '), to, operator(close));

const equation = (left: Notation, right: Notation): Notation => row(left, operator(' = '), right);
const point = (x: Notation, y: Notation): Notation => parentheses(row(x, operator(' | '), y));

function approximate(x: Value, y: Value): Notation | null {
    if (isPlain(x) && isPlain(y)) return null;
    return row(operator('≈ '), point(writeDecimal(x.value, DIGITS), writeDecimal(y.value, DIGITS)));
}

interface NamedPoint {
    readonly x: Value;
    readonly y: Value;
}

function pointRow(
    badge: string,
    label: string,
    { x, y }: NamedPoint,
    index: number | null,
    note: string,
): ReportRow {
    const name =
        index === null
            ? symbol(badge)
            : subscript(symbol(badge), { type: 'number', text: String(index) });
    return {
        badge,
        label,
        content: row(name, point(writeValue(x), writeValue(y))),
        approximation: approximate(x, y),
        note,
        x: x.value,
        tone: 'neutral',
    };
}

/** Nummeriert Punkte gleicher Art nur, wenn es mehrere gibt. */
function numbered<T>(items: readonly T[], write: (item: T, index: number | null) => ReportRow) {
    return items.map((item, index) => write(item, items.length > 1 ? index + 1 : null));
}

function writeEdge(edge: Edge): Notation {
    switch (edge.type) {
        case 'finite':
            return writeValue(edge.value);
        case 'infinite':
            return edge.sign > 0 ? INFINITY : row(operator('−'), INFINITY);
        case 'undefined':
            return text('nicht definiert');
        case 'unknown':
            return text('kein Grenzwert gefunden');
    }
}

const ZERO_VALUE: Value = { value: 0, exact: null };

function zeroSection({ zeros, zeroRanges }: Discussion): ReportSection {
    return {
        title: 'Nullstellen',
        rows: [
            ...numbered(zeros, (zero, index) => {
                const { multiplicity, changesSign } = zero;
                const size =
                    multiplicity === null
                        ? ''
                        : (MULTIPLICITIES[multiplicity] ?? `${multiplicity}-fach`);
                const crossing = changesSign ? 'schneidet die x-Achse' : 'berührt die x-Achse';
                return pointRow(
                    'N',
                    'Nullstelle',
                    { x: zero.x, y: ZERO_VALUE },
                    index,
                    [size, crossing].filter((part) => part !== '').join(', '),
                );
            }),
            ...zeroRanges.map(({ from, to }) =>
                statement('Überall null', interval(writeValue(from), writeValue(to))),
            ),
        ],
        empty: 'Keine Nullstellen im Intervall.',
    };
}

function extremumSection({ extrema }: Discussion): ReportSection {
    const describe = ({ kind, isGlobal, isKink }: Extremum): string => {
        const scope = isGlobal ? 'absolutes' : 'lokales';
        const name = kind === 'maximum' ? 'Maximum' : 'Minimum';
        return `${scope} ${name}${isGlobal ? ' im Intervall' : ''}${isKink ? ', Knick' : ''}`;
    };
    const write = (kind: Extremum['kind'], badge: string, label: string): ReportRow[] =>
        numbered(
            extrema.filter((extremum) => extremum.kind === kind),
            (extremum, index) => pointRow(badge, label, extremum, index, describe(extremum)),
        );
    const rows = [...write('maximum', 'H', 'Hochpunkt'), ...write('minimum', 'T', 'Tiefpunkt')];
    return {
        title: 'Extrempunkte',
        rows: rows.toSorted((a, b) => (a.x ?? 0) - (b.x ?? 0)),
        empty: 'Keine Extrempunkte im Inneren des Intervalls.',
    };
}

function inflectionSection({ inflections }: Discussion): ReportSection {
    return {
        title: 'Wendepunkte',
        rows: numbered(inflections, (inflection, index) => {
            const { slope, isSaddle } = inflection;
            const entry = pointRow(
                isSaddle ? 'S' : 'W',
                isSaddle ? 'Sattelpunkt' : 'Wendepunkt',
                inflection,
                index,
                '',
            );
            return {
                ...entry,
                note: isSaddle ? 'waagerechte Tangente' : `Steigung ${toText(writeValue(slope))}`,
            };
        }),
        empty: 'Keine Wendepunkte im Intervall.',
    };
}

const SINGULARITY_LABELS: Readonly<Record<Singularity['kind'], readonly [string, string]>> = {
    edge: ['R', 'Rand des Definitionsbereichs'],
    gap: ['L', 'Hebbare Lücke'],
    jump: ['Sp', 'Sprungstelle'],
    pole: ['P', 'Polstelle'],
    unknown: ['?', 'Verhalten offen'],
};

function singularitySection({ singularities }: Discussion): ReportSection {
    return {
        title: 'Lücken, Pole und Sprünge',
        rows: singularities.map(({ x, kind, below, above }) => {
            const [badge, label] = SINGULARITY_LABELS[kind];
            const isTwoSided = below.type === 'infinite' && above.type === 'infinite';
            const change = isTwoSided
                ? below.sign === above.sign
                    ? 'ohne Vorzeichenwechsel'
                    : 'mit Vorzeichenwechsel'
                : '';
            const limits =
                kind === 'gap' && below.type === 'finite'
                    ? row(text('stetig ergänzbar mit '), writeValue(below.value))
                    : row(text('links '), writeEdge(below), text(', rechts '), writeEdge(above));
            return {
                badge,
                label,
                content: row(equation(writeTerm(X), writeValue(x)), text(': '), limits),
                approximation: isPlain(x)
                    ? null
                    : row(operator('≈ '), writeDecimal(x.value, DIGITS)),
                note: change === '' ? label : `${label} ${change}`,
                x: x.value,
                tone: 'neutral' as const,
            };
        }),
        empty: 'Im Intervall überall stetig.',
    };
}

function sectionRows<Direction extends string>(
    sections: readonly {
        readonly from: Value;
        readonly to: Value;
        readonly direction: Direction;
    }[],
    names: Readonly<Record<Direction, string>>,
): ReportRow[] {
    return sections.map(({ from, to, direction }) => ({
        ...statement(names[direction], interval(writeValue(from), writeValue(to))),
        approximation:
            isPlain(from) && isPlain(to)
                ? null
                : row(
                      operator('≈ '),
                      interval(writeDecimal(from.value, DIGITS), writeDecimal(to.value, DIGITS)),
                  ),
    }));
}

function writeRange({ range }: Discussion): Notation {
    if (range === null) return text('leer: im Intervall nirgends definiert');
    const { low, high } = range;
    return interval(
        low.value === null ? row(operator('−'), INFINITY) : writeValue(low.value),
        high.value === null ? INFINITY : writeValue(high.value),
        low.isAttained ? '[' : '(',
        high.isAttained ? ']' : ')',
    );
}

const SIDES = { both: '', left: ' für x → −∞', right: ' für x → ∞' } as const;

function overviewSection(discussion: Discussion): ReportSection {
    const { conditions, symmetry, period, intercept, behaviour, asymptotes } = discussion;
    const rows: ReportRow[] = [];
    if (discussion.isExact) {
        rows.push(
            statement(
                'Definitionsbereich',
                writeConditions(conditions) ?? row(writeTerm(X), operator(' ∈ '), symbol('ℝ')),
            ),
        );
    }
    if (symmetry !== null) {
        const content =
            symmetry === 'even' ? 'achsensymmetrisch zur y-Achse' : 'punktsymmetrisch zum Ursprung';
        rows.push(statement('Symmetrie', content, 'proof'));
    } else if (discussion.isExact) {
        rows.push(statement('Symmetrie', 'keine zur y-Achse oder zum Ursprung'));
    }
    if (period !== null) {
        rows.push(statement('Periode', equation(symbol('p'), writeTerm(period)), 'proof'));
    }
    if (intercept !== null) {
        rows.push(
            statement('y-Achse', equation(row(symbol('f'), text('(0)')), writeValue(intercept))),
        );
    }
    if (behaviour !== null) {
        for (const [label, edge] of [
            ['x → −∞', behaviour.left],
            ['x → ∞', behaviour.right],
        ] as const) {
            if (edge.type === 'unknown' && period !== null) continue;
            const content =
                edge.type === 'finite' || edge.type === 'infinite'
                    ? row(symbol('f'), text('(x) → '), writeEdge(edge))
                    : writeEdge(edge);
            rows.push(statement(label, content));
        }
    }
    for (const { term, side } of asymptotes) {
        const content = row(equation(symbol('y'), writeTerm(term)), text(SIDES[side]));
        rows.push(statement('Asymptote', content));
    }
    rows.push(statement('Werte im Intervall', writeRange(discussion)));
    return { title: 'Überblick', rows, empty: '' };
}

const INCOMPLETE: ReportSection = {
    title: 'Hinweis',
    rows: [
        statement(
            'Zu viele Stellen',
            'Im Intervall liegen über 200 Nullstellen, Extrem- oder Wendestellen. Ein kleineres Intervall zeigt sie einzeln.',
            'warning',
        ),
    ],
    empty: '',
};

function warnings({ isExact, singularities }: Discussion): ReportRow[] {
    const rows: ReportRow[] = [];
    if (!isExact) {
        rows.push(
            statement(
                'Numerisch',
                'Die Funktion hat keinen durchgehend differenzierbaren Term. Alle Stellen sind auf einem Raster gesucht und gerundet; Wendepunkte und Asymptoten fehlen.',
                'warning',
            ),
        );
    }
    if (singularities.some(({ kind }) => kind === 'unknown')) {
        rows.push(
            statement(
                'Unvollständig',
                'Nahe der offenen Stelle können weitere Punkte liegen, die hier fehlen.',
                'warning',
            ),
        );
    }
    return rows;
}

/** Gliedert die Ergebnisse in der Reihenfolge einer Kurvendiskussion. */
export function reportDiscussion(discussion: Discussion): ReportSection[] {
    const overview = overviewSection(discussion);
    if (discussion.isIncomplete) {
        const rows = overview.rows.filter(({ label }) => label !== 'Werte im Intervall');
        return [INCOMPLETE, { ...overview, rows }];
    }
    return [
        { ...overview, rows: [...warnings(discussion), ...overview.rows] },
        zeroSection(discussion),
        extremumSection(discussion),
        ...(discussion.isExact ? [inflectionSection(discussion)] : []),
        singularitySection(discussion),
        {
            title: 'Monotonie',
            rows: sectionRows(discussion.trends, TRENDS),
            empty: 'Im Intervall nicht bestimmbar.',
        },
        ...(discussion.isExact
            ? [
                  {
                      title: 'Krümmung',
                      rows: sectionRows(discussion.bends, BENDS),
                      empty: 'Im Intervall nicht bestimmbar.',
                  },
              ]
            : []),
    ];
}

/** Funktionsterm als Überschrift: f₁(x) = … */
export function writeFunction({ exact, source }: PlotFunction, name: string): Notation {
    const [letter, index] = [name.charAt(0), name.slice(1)] as const;
    const head =
        index === '' ? symbol(letter) : subscript(symbol(letter), { type: 'number', text: index });
    return row(
        head,
        text('(x)'),
        operator(' = '),
        exact === null ? text(source) : writeTerm(exact.term),
    );
}

export function reportIntersections(
    entries: readonly {
        readonly names: readonly [string, string];
        /** `null` bei zu vielen oder unendlich vielen Schnittpunkten */
        readonly points: readonly Intersection[] | null;
    }[],
): ReportSection {
    return {
        title: 'Schnittpunkte',
        rows: entries.flatMap(({ names, points }) => {
            const label = names.join(' und ');
            if (points === null) return [statement(label, 'mehr, als sich einzeln angeben lassen')];
            return numbered(points, (item, index) => ({
                ...pointRow('Q', label, item, index, label),
            }));
        }),
        empty: 'Keine Schnittpunkte im Intervall.',
    };
}

/** Zeile als Text zum Kopieren */
export function rowToText({ label, content, approximation, note }: ReportRow): string {
    const parts = [
        toText(content),
        ...(approximation === null ? [] : [toText(approximation)]),
        ...(note === '' || note === label ? [] : [`(${note})`]),
    ];
    return `${label}: ${parts.join(' ')}`;
}
