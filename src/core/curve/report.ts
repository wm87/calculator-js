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
import { writeApproximation, writeDecimal } from '../calculus/reports.ts';
import { isNumber, X } from '../calculus/term.ts';
import { isExactWith } from '../exact/decimal.ts';
import { compareValues, type Range } from './anatomy.ts';
import type {
    Contact,
    Discussion,
    Edge,
    Extremum,
    Intersection,
    OpenKind,
    RangeEnd,
    Singularity,
    Value,
    ZeroPoint,
} from './discussion.ts';
import { isDigitSource, isDisguised } from './edges.ts';
import { isPointPart, type RangePart, type ValueSet } from './image.ts';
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
    /** Höhe eines Punkts; an derselben gerundeten Stelle können mehrere liegen. */
    readonly y: number | null;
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
    y: null,
    tone,
});

// --- Werte ---------------------------------------------------------------------------------------

/**
 * Ob nur gerundete Ziffern des Werts dastehen. Trifft die Dezimalzahl ihn genau, wie bei einem
 * Sprung an der Stelle 2, ist nichts gerundet.
 */
const isRounded = (value: Value): boolean =>
    value.exact === null
        ? isDisguised(value) || Number(value.value.toPrecision(DIGITS)) !== value.value
        : isDigitSource(value);

/** Ob eine Dezimalzahl daneben nichts Neues sagt */
const isPlain = (value: Value): boolean =>
    value.exact === null ||
    isDigitSource(value) ||
    (isNumber(value.exact) && value.exact.value.d === 1n);

/** Ob die Dezimalzahl den Wert genau trifft: −0.75 ist −3/4, 0.333333 aber nicht 1/3. */
const isDecimal = (value: Value): boolean =>
    value.exact === null
        ? !isRounded(value)
        : isNumber(value.exact) && isExactWith(value.exact.value, DIGITS);

/** Gerundeter Wert; ohne exakten Term ist über 10³⁰⁸ nur noch die Größenordnung bekannt. */
function writeRounded({ value, exact }: Value): Notation {
    const written = exact === null ? null : writeApproximation(exact, DIGITS);
    if (written !== null) return written;
    if (Number.isFinite(value)) return writeDecimal(value, DIGITS);
    return text(value > 0 ? 'über 10³⁰⁸' : 'unter −10³⁰⁸');
}

const writeValue = (value: Value): Notation =>
    value.exact === null || isDigitSource(value) ? writeRounded(value) : writeTerm(value.exact);

/** Wert mit einem ≈ davor, wenn er gerundet ist */
const writeMarked = (value: Value): Notation =>
    isRounded(value) ? row(operator('≈ '), writeValue(value)) : writeValue(value);

/** Gleichung, die bei einem gerundeten Wert keine Gleichheit behauptet */
const equation = (left: Notation, value: Value): Notation =>
    row(left, operator(isRounded(value) ? ' ≈ ' : ' = '), writeValue(value));

const point = (x: Notation, y: Notation): Notation => parentheses(row(x, operator(' | '), y));

/** Ob als Dezimalzahl 0 dastünde, obwohl der Wert wie 1/e^640000 nicht null ist */
const isVanishing = (value: Value): boolean =>
    value.exact !== null && !isNumber(value.exact) && toText(writeRounded(value)) === '0';

/** Dezimalwerte neben einem Inhalt, der sie nicht schon zeigt */
const approximate = (values: readonly Value[], write: () => Notation): Notation | null =>
    values.every(isPlain) || values.some(isVanishing)
        ? null
        : row(operator(values.every(isDecimal) ? '= ' : '≈ '), write());

const interval = (
    from: Notation,
    to: Notation,
    open: '(' | '[' = '(',
    close: ')' | ']' = ')',
): Notation => row(operator(open), from, operator('; '), to, operator(close));

function rangeRow(label: string, { from, to }: Range): ReportRow {
    const written = interval(writeValue(from), writeValue(to));
    const isInexact = isRounded(from) || isRounded(to);
    return {
        ...statement(label, isInexact ? row(operator('≈ '), written) : written),
        approximation: approximate([from, to], () =>
            interval(writeRounded(from), writeRounded(to)),
        ),
    };
}

// --- Punkte --------------------------------------------------------------------------------------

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
    const isInexact = isRounded(x) || isRounded(y);
    return {
        badge,
        label,
        content: row(
            name,
            ...(isInexact ? [operator(' ≈ ')] : []),
            point(writeValue(x), writeValue(y)),
        ),
        approximation: approximate([x, y], () => point(writeRounded(x), writeRounded(y))),
        note,
        x: x.value,
        y: y.value,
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
            return writeMarked(edge.value);
        case 'infinite':
            return edge.sign > 0 ? INFINITY : row(operator('−'), INFINITY);
        case 'undefined':
            return text('nicht definiert');
        case 'unknown':
            return text('kein Grenzwert gefunden');
    }
}

const ZERO_VALUE: Value = { value: 0, exact: null };

/** Ob die Liste dieser Stellen nur gesucht und nicht bewiesen vollständig ist */
const isSearched = ({ isExact, open }: Discussion, kind: OpenKind): boolean =>
    !isExact || open.includes(kind);

/** Aussage über eine leere Liste; ohne Beweis ist nur gesagt, dass nichts gefunden wurde. */
const emptyText = (discussion: Discussion, kind: OpenKind, name: string, place: string): string =>
    isSearched(discussion, kind)
        ? `Keine ${name} gefunden (numerisch gesucht).`
        : `Keine ${name} ${place}.`;

const CONTACTS: Readonly<Record<Contact, string>> = {
    crosses: 'schneidet die x-Achse',
    touches: 'berührt die x-Achse',
    ends: 'der Graph endet hier auf der x-Achse',
    alone: 'einzelner Punkt auf der x-Achse',
    jumps: 'an einer Sprungstelle',
    open: '',
};

function zeroSection(discussion: Discussion): ReportSection {
    const { zeros, zeroRanges, singularities, isExact } = discussion;
    // Bei ln(x + 7) − 6x liegt eine Nullstelle so nah an −7, dass gerundet nur −7 übrig bleibt.
    const placeOf = ({ x: { value, exact }, contact }: ZeroPoint): string => {
        const isBeside = isExact && exact === null && contact === 'crosses';
        return isBeside && singularities.some(({ x }) => x.value === value)
            ? ' dicht neben dieser Stelle'
            : '';
    };
    return {
        title: 'Nullstellen',
        rows: [
            ...numbered(zeros, (zero, index) => {
                const { multiplicity, contact } = zero;
                const size =
                    multiplicity === null
                        ? ''
                        : (MULTIPLICITIES[multiplicity] ?? `${multiplicity}-fach`);
                return pointRow(
                    'N',
                    'Nullstelle',
                    { x: zero.x, y: ZERO_VALUE },
                    index,
                    [size, `${CONTACTS[contact]}${placeOf(zero)}`]
                        .filter((part) => part !== '')
                        .join(', '),
                );
            }),
            ...zeroRanges.map((range) => rangeRow('Überall null', range)),
        ],
        empty: emptyText(discussion, 'zeros', 'Nullstellen', 'im Intervall'),
    };
}

function describeExtremum({ kind, isGlobal, isKink, isJump }: Extremum): string {
    const scope = isGlobal ? 'absolutes' : 'lokales';
    const name = kind === 'maximum' ? 'Maximum' : 'Minimum';
    const shape = isKink ? ', Knick' : isJump ? ', an einer Sprungstelle' : '';
    return `${scope} ${name}${isGlobal ? ' im Intervall' : ''}${shape}`;
}

function extremumSection(discussion: Discussion): ReportSection {
    const { extrema, trends, singularities } = discussion;
    const write = (kind: Extremum['kind'], badge: string, label: string): ReportRow[] =>
        numbered(
            extrema.filter((extremum) => extremum.kind === kind),
            (extremum, index) =>
                pointRow(badge, label, extremum, index, describeExtremum(extremum)),
        );
    const rows = [...write('maximum', 'H', 'Hochpunkt'), ...write('minimum', 'T', 'Tiefpunkt')];
    // Auf einem Plateau ist jede Stelle zugleich Hoch- und Tiefpunkt, am Rand gibt es Randextrema.
    const isFlat = trends.some(({ direction }) => direction === 'constant');
    const hasEdges = singularities.some(({ kind, own }) => kind === 'edge' && own !== null);
    const place = hasEdges ? 'außer an den Rändern' : 'im Inneren des Intervalls';
    return {
        title: 'Extrempunkte',
        rows: rows.toSorted((a, b) => (a.x ?? 0) - (b.x ?? 0)),
        empty: emptyText(
            discussion,
            'extrema',
            isFlat ? 'einzelnen Extrempunkte' : 'Extrempunkte',
            place,
        ),
    };
}

function inflectionSection(discussion: Discussion): ReportSection {
    const { inflections } = discussion;
    return {
        title: 'Wendepunkte',
        rows: numbered(inflections, (inflection, index) => {
            const { slope, isVertical, isSaddle } = inflection;
            const entry = pointRow(
                isSaddle ? 'S' : 'W',
                isSaddle ? 'Sattelpunkt' : 'Wendepunkt',
                inflection,
                index,
                '',
            );
            const steepness = isVertical
                ? 'senkrechte Tangente'
                : `Steigung ${toText(writeMarked(slope))}`;
            return { ...entry, note: isSaddle ? 'waagerechte Tangente' : steepness };
        }),
        empty: emptyText(discussion, 'inflections', 'Wendepunkte', 'im Intervall'),
    };
}

// --- Lücken, Pole und Sprünge --------------------------------------------------------------------

const SINGULARITY_LABELS: Readonly<Record<Singularity['kind'], readonly [string, string]>> = {
    edge: ['R', 'Rand des Definitionsbereichs'],
    gap: ['L', 'Hebbare Lücke'],
    jump: ['Sp', 'Sprungstelle'],
    point: ['E', 'Einzelner Punkt'],
    pole: ['P', 'Polstelle'],
    unknown: ['?', 'Verhalten offen'],
};

function describeChange({ below, above }: Singularity): string {
    if (below.type !== 'infinite' || above.type !== 'infinite') return '';
    return below.sign === above.sign ? ' ohne Vorzeichenwechsel' : ' mit Vorzeichenwechsel';
}

/** Verhalten an der Stelle; der Wert selbst zählt, wo er als einziger aus der Reihe fällt. */
function writeSurroundings({ kind, own, below, above }: Singularity): Notation {
    if (kind === 'gap' && below.type === 'finite') {
        return row(text('stetig ergänzbar mit '), writeMarked(below.value));
    }
    // Beide Grenzwerte sind bekannt und die Stelle bleibt offen: Dann fehlt nur der Wert selbst.
    const isUnsettled = kind === 'unknown' && below.type === 'finite' && above.type === 'finite';
    const isAlone =
        own !== null &&
        (kind === 'point' ||
            (below.type === 'finite' &&
                above.type === 'finite' &&
                [below, above].every(({ value }) => compareValues(value, own) !== 0)));
    return row(
        ...(kind === 'point'
            ? []
            : [text('links '), writeEdge(below), text(', rechts '), writeEdge(above)]),
        ...(kind !== 'point' && isAlone ? [text(', ')] : []),
        ...(isAlone ? [text('dort selbst '), writeMarked(own)] : []),
        ...(isUnsettled ? [text(', dort selbst nicht bestimmbar')] : []),
    );
}

function singularityRow(singularity: Singularity): ReportRow {
    const { x, kind } = singularity;
    const [badge, label] = SINGULARITY_LABELS[kind];
    // Hinter dem Grenzwert läse sich die Dezimalzahl als dessen Näherung.
    const decimal = approximate([x], () => writeRounded(x));
    return {
        badge,
        label,
        content: row(
            equation(writeTerm(X), x),
            ...(decimal === null ? [] : [text(' '), decimal]),
            text(': '),
            writeSurroundings(singularity),
        ),
        approximation: null,
        note: `${label}${describeChange(singularity)}`,
        x: x.value,
        y: null,
        tone: 'neutral',
    };
}

function singularitySection(discussion: Discussion): ReportSection {
    const { singularities, range } = discussion;
    return {
        title: 'Lücken, Pole und Sprünge',
        rows: singularities.map(singularityRow),
        empty: isSearched(discussion, 'singularities')
            ? 'Keine Unstetigkeit gefunden (numerisch gesucht).'
            : range === null
              ? 'Im Intervall nirgends definiert.'
              : 'Im Intervall überall stetig.',
    };
}

// --- Überblick -----------------------------------------------------------------------------------

/** So viele Teile eines Wertebereichs lassen sich noch überblicken. */
const MAX_PARTS = 8;

/** Schreibt einen Wert exakt oder als Dezimalzahl. */
type Writer = (value: Value) => Notation;

const writeEnd = ({ value }: RangeEnd, sign: -1 | 1, write: Writer): Notation => {
    if (value !== null) return write(value);
    return sign < 0 ? row(operator('−'), INFINITY) : INFINITY;
};

const writePart = ({ low, high }: RangePart, write: Writer): Notation =>
    interval(
        writeEnd(low, -1, write),
        writeEnd(high, 1, write),
        low.isAttained ? '[' : '(',
        high.isAttained ? ']' : ')',
    );

/** Einzelne Werte stehen gemeinsam in einer Menge, etwa {−1; 1} bei |x|/x. */
function writeParts(parts: readonly RangePart[], write: Writer): Notation[] {
    const written: Notation[] = [];
    let singles: Notation[] = [];
    const flush = (): void => {
        const items = singles.flatMap((item, index) =>
            index === 0 ? [item] : [operator('; '), item],
        );
        if (items.length > 0) written.push(row(text('{'), ...items, text('}')));
        singles = [];
    };
    for (const part of parts) {
        if (isPointPart(part)) {
            singles.push(writeEnd(part.low, -1, write));
            continue;
        }
        flush();
        written.push(writePart(part, write));
    }
    flush();
    return written;
}

const writeUnion = (parts: readonly RangePart[], write: Writer): Notation =>
    row(
        ...writeParts(parts, write).flatMap((part, index) =>
            index === 0 ? [part] : [text(' ∪ '), part],
        ),
    );

function rowOfValues({ parts, isComplete }: ValueSet): ReportRow {
    const label = 'Werte im Intervall';
    const [first, last] = [parts[0], parts.at(-1)];
    if (first === undefined || last === undefined) return statement(label, 'nicht bestimmbar');
    const isShort = parts.length <= MAX_PARTS;
    const shown = isShort ? parts : [{ low: first.low, high: last.high }];
    const remark = parts.every(isPointPart)
        ? `, darin nur ${parts.length} einzelne Werte`
        : ` mit ${parts.length - 1} Lücken`;
    const ends = shown.flatMap(({ low, high }) => [low.value, high.value]);
    const known = ends.filter((value) => value !== null);
    const content = row(
        ...(isComplete ? [] : [text('mindestens ')]),
        ...(known.some(isRounded) ? [operator('≈ ')] : []),
        writeUnion(shown, writeValue),
        ...(isShort ? [] : [text(remark)]),
    );
    return {
        ...statement(label, content),
        approximation: approximate(known, () => writeUnion(shown, writeRounded)),
    };
}

const SYMMETRIES = {
    even: 'achsensymmetrisch zur y-Achse',
    odd: 'punktsymmetrisch zum Ursprung',
} as const;

function symmetryRow({ symmetry, symmetryCertainty }: Discussion): ReportRow[] {
    if (symmetryCertainty === null) return [];
    if (symmetry === null) {
        const isRefuted = symmetryCertainty === 'refuted';
        return [
            statement(
                'Symmetrie',
                isRefuted ? 'keine zur y-Achse oder zum Ursprung' : 'nicht bestimmbar',
            ),
        ];
    }
    return symmetryCertainty === 'proven'
        ? [statement('Symmetrie', SYMMETRIES[symmetry], 'proof')]
        : [statement('Symmetrie', `vermutlich ${SYMMETRIES[symmetry]} (numerisch geprüft)`)];
}

const SIDES = { both: '', left: ' für x → −∞', right: ' für x → ∞' } as const;

function overviewSection(discussion: Discussion, name: Notation): ReportSection {
    const { conditions, period, intercept, behaviour, asymptotes, range } = discussion;
    const rows: ReportRow[] = [];
    if (discussion.isExact) {
        rows.push(
            statement(
                'Definitionsbereich',
                writeConditions(conditions) ?? row(writeTerm(X), operator(' ∈ '), symbol('ℝ')),
            ),
        );
    }
    rows.push(...symmetryRow(discussion));
    if (period !== null) {
        const content = row(symbol('p'), operator(' = '), writeTerm(period));
        rows.push(statement('Periode', content, 'proof'));
    }
    if (intercept !== null) {
        rows.push({
            ...statement('y-Achse', equation(row(name, text('(0)')), intercept)),
            approximation: approximate([intercept], () => writeRounded(intercept)),
        });
    }
    if (behaviour !== null) {
        for (const [label, edge] of [
            ['x → −∞', behaviour.left],
            ['x → ∞', behaviour.right],
        ] as const) {
            if (edge.type === 'unknown' && period !== null) continue;
            const content =
                edge.type === 'finite' || edge.type === 'infinite'
                    ? row(name, text('(x) → '), writeEdge(edge))
                    : writeEdge(edge);
            rows.push(statement(label, content));
        }
    }
    for (const { term, side } of asymptotes) {
        const content = row(symbol('y'), operator(' = '), writeTerm(term), text(SIDES[side]));
        rows.push(statement('Asymptote', content));
    }
    rows.push(
        range === null
            ? statement('Werte im Intervall', 'leer: im Intervall nirgends definiert')
            : rowOfValues(range),
    );
    return { title: 'Überblick', rows, empty: '' };
}

const INCOMPLETE: ReportSection = {
    title: 'Hinweis',
    rows: [
        statement(
            'Zu viele Stellen',
            'Im Intervall liegen über 200 Nullstellen, Extrem-, Wende- oder Sprungstellen. Ein kleineres Intervall zeigt sie einzeln.',
            'warning',
        ),
    ],
    empty: '',
};

const OPEN_NAMES: Readonly<Record<OpenKind, string>> = {
    zeros: 'Nullstellen',
    extrema: 'Extrempunkte',
    inflections: 'Wendepunkte',
    singularities: 'Unstetigkeiten',
};

function warnings({ isExact, singularities, open }: Discussion): ReportRow[] {
    const rows: ReportRow[] = [];
    if (!isExact) {
        rows.push(
            statement(
                'Numerisch',
                'Eine exakte Ableitung gibt es für diese Funktion hier nicht. Alle Stellen sind auf einem Raster gesucht und gerundet; Wendepunkte und Asymptoten fehlen.',
                'warning',
            ),
        );
    }
    const isOpen = singularities.some(({ below, above }) =>
        [below, above].some(({ type }) => type === 'unknown'),
    );
    if (isOpen) {
        rows.push(
            statement(
                'Unvollständig',
                'Nahe der offenen Stelle können weitere Punkte liegen, die hier fehlen.',
                'warning',
            ),
        );
    }
    if (open.length > 0) {
        const names = open.map((kind) => OPEN_NAMES[kind]).join(', ');
        rows.push(
            statement(
                'Numerisch gesucht',
                `Weitere Stellen sind möglich: ${names}. Auch Monotonie, Krümmung und Wertebereich gelten nur, soweit alle gefunden sind.`,
                'warning',
            ),
        );
    }
    return rows;
}

// --- Bericht -------------------------------------------------------------------------------------

/** Name einer Funktion: f oder mit Nummer f₁ */
function writeName(name: string): Notation {
    const [letter, index] = [name.charAt(0), name.slice(1)] as const;
    return index === ''
        ? symbol(letter)
        : subscript(symbol(letter), { type: 'number', text: index });
}

/** Gliedert die Ergebnisse in der Reihenfolge einer Kurvendiskussion. */
export function reportDiscussion(discussion: Discussion, name = 'f'): ReportSection[] {
    const overview = overviewSection(discussion, writeName(name));
    if (discussion.isIncomplete) {
        const rows = overview.rows.filter(({ label }) => label !== 'Werte im Intervall');
        return [INCOMPLETE, { ...overview, rows }];
    }
    const undetermined =
        discussion.range === null
            ? 'Im Intervall nirgends definiert.'
            : 'Im Intervall nicht bestimmbar.';
    return [
        { ...overview, rows: [...warnings(discussion), ...overview.rows] },
        zeroSection(discussion),
        extremumSection(discussion),
        ...(discussion.isExact ? [inflectionSection(discussion)] : []),
        singularitySection(discussion),
        {
            title: 'Monotonie',
            rows: discussion.trends.map((trend) => rangeRow(TRENDS[trend.direction], trend)),
            empty: undetermined,
        },
        ...(discussion.isExact
            ? [
                  {
                      title: 'Krümmung',
                      rows: discussion.bends.map((bend) => rangeRow(BENDS[bend.direction], bend)),
                      empty: undetermined,
                  },
              ]
            : []),
    ];
}

/** Funktionsterm als Überschrift: f₁(x) = …, mit einem gerundeten ANS f₁(x) ≈ … */
export function writeFunction(
    { exact, source }: PlotFunction,
    name: string,
    isRoundedAns = false,
): Notation {
    return row(
        writeName(name),
        text('(x)'),
        operator(isRoundedAns ? ' ≈ ' : ' = '),
        exact === null ? text(source) : writeTerm(exact.term),
    );
}

/** Gemeinsame Punkte eines Paars von Funktionen */
interface IntersectionEntry {
    readonly names: readonly [string, string];
    /** `null` bei zu vielen oder unendlich vielen Schnittpunkten, `unsettled` ohne Ergebnis */
    readonly points: readonly Intersection[] | 'unsettled' | null;
    /** Abschnitte, auf denen beide Graphen zusammenfallen */
    readonly overlaps?: readonly Range[];
    /** `false`, wenn es noch weitere geben kann */
    readonly isComplete?: boolean;
}

const LOWERED = '₀₁₂₃₄₅₆₇₈₉';
/** Name für Beschriftungen, die nur aus Text bestehen: f₁ */
const toLabel = (name: string): string =>
    name.replace(/\d/g, (digit) => LOWERED[Number(digit)] ?? digit);

export function reportIntersections(entries: readonly IntersectionEntry[]): ReportSection {
    const isSearchedOnly = entries.some(({ isComplete }) => isComplete === false);
    return {
        title: 'Schnittpunkte',
        rows: entries.flatMap(({ names, points, overlaps = [], isComplete = true }) => {
            const label = names.map(toLabel).join(' und ');
            if (points === null) return [statement(label, 'mehr, als sich einzeln angeben lassen')];
            if (points === 'unsettled') {
                return [statement(label, 'nicht bestimmbar, zu viele Sprünge oder Schwingungen')];
            }
            const rows = [
                ...numbered(points, (item, index) => pointRow('Q', label, item, index, label)),
                ...overlaps.map((range) => {
                    const { content, ...rest } = rangeRow(label, range);
                    return { ...rest, content: row(text('deckungsgleich auf '), content) };
                }),
            ];
            const isOpen = !isComplete && rows.length > 0;
            const hint = 'numerisch gesucht, weitere Schnittpunkte sind möglich';
            return isOpen ? [...rows, statement(label, hint)] : rows;
        }),
        empty: isSearchedOnly
            ? 'Keine Schnittpunkte gefunden (numerisch gesucht).'
            : 'Keine Schnittpunkte im Intervall.',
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
