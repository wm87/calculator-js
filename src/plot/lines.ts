import {
    sampleCurve,
    type Curve,
    type SampleOptions,
    type SamplePoint,
    type Viewport,
} from '../core/curve/sampling.ts';

/** Zuletzt gezeichnete Linie einer Kurve und wofür sie noch taugt */
interface Drawn {
    readonly view: Viewport;
    readonly options: SampleOptions;
    readonly points: readonly SamplePoint[];
    /** Größe des Ausschnitts, für den die Punkte dicht genug liegen */
    readonly width: number;
    readonly height: number;
    /** Außerhalb sind die Höhen gekürzt. */
    readonly low: number;
    readonly high: number;
}
const drawn = new WeakMap<Curve, Drawn>();

/** Kostet ein genauer Wert mehr Mikrosekunden, ruckelt das Bild, wenn jedes alle neu rechnet. */
const SLOW = 500;
const SLOW_ENCLOSURE = 40;
const isSlow = ({ blur, precise, enclosureCost = 0 }: Curve): boolean =>
    blur > 0 || enclosureCost > SLOW_ENCLOSURE || (precise?.cost ?? 0) > SLOW;

/**
 * Eine Linie weicht höchstens 0,15 % der Bildhöhe von der Kurve ab, dreißigfach vergrößert also keine
 * 5 %. Mehr soll es auch für die kurze Zeit der Bewegung nicht sein.
 */
const MAX_MAGNIFICATION = 30;
/** Ein kleinerer Rest lohnt sich nicht. */
const MIN_OVERLAP = 0.3;

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function remember(curve: Curve, line: Drawn): readonly SamplePoint[] {
    drawn.set(curve, line);
    return line.points;
}

/** So weit über und unter dem Bild reichen die Höhen, bevor sie gekürzt werden. */
const reachOf = ({ low, high }: Viewport) => ({ low: 2 * low - high, high: 2 * high - low });

const draw = (curve: Curve, view: Viewport, options: SampleOptions): readonly SamplePoint[] =>
    remember(curve, {
        view,
        options,
        points: sampleCurve(curve, view, options),
        width: view.to - view.from,
        height: view.high - view.low,
        ...reachOf(view),
    });

/** Ob die alte Linie im neuen Ausschnitt, bis zu `magnification`-mal vergrößert, noch gut aussieht */
function isUsable(
    last: Drawn,
    view: Viewport,
    { breaks, marks }: SampleOptions,
    magnification: number,
): boolean {
    const { view: old, options, low, high } = last;
    const [width, height] = [view.to - view.from, view.high - view.low];
    const overlap = Math.min(old.to, view.to) - Math.max(old.from, view.from);
    return (
        isSame([options.breaks, options.marks], [breaks, marks]) &&
        low <= view.low &&
        high >= view.high &&
        width * magnification >= last.width &&
        height * magnification >= last.height &&
        overlap >= MIN_OVERLAP * width
    );
}

/** Lässt stehen, was von der alten Linie zu sehen ist, und rechnet nur den neuen Rand. */
function extend(
    curve: Curve,
    last: Drawn,
    view: Viewport,
    options: SampleOptions,
): readonly SamplePoint[] {
    const { view: old, points, low, high } = last;
    const [start, end] = [Math.max(view.from, old.from), Math.min(view.to, old.to)];
    const strip = (from: number, to: number): readonly SamplePoint[] =>
        from < to ? sampleCurve(curve, view, { ...options, part: { from, to } }) : [];
    // Ohne neuen Rand reicht die Linie mit je einem Punkt über den Ausschnitt hinaus.
    const before = start > old.from ? points.findLast(({ x }) => x < start) : undefined;
    const after = end < old.to ? points.find(({ x }) => x > end) : undefined;
    const reach = reachOf(view);
    return remember(curve, {
        ...last,
        view,
        options,
        points: [
            ...strip(view.from, start),
            ...(before === undefined ? [] : [before]),
            ...points.filter(({ x }) => x >= start && x <= end),
            ...(after === undefined ? [] : [after]),
            ...strip(end, view.to),
        ],
        low: Math.max(low, reach.low),
        high: Math.min(high, reach.high),
    });
}

/**
 * Linienzug im Ausschnitt; ändert sich nur die Stelle x, bleibt er derselbe. Ableitungen aus
 * Funktionswerten hängen nicht vom Aufwand ab; ist das Bild nur verschoben, genügt der neue Rand.
 */
export function lineOf(
    curve: Curve,
    view: Viewport,
    options: SampleOptions,
): readonly SamplePoint[] {
    const last = drawn.get(curve);
    if (last === undefined) return draw(curve, view, options);
    if (isSame([last.view, last.options], [view, options])) return last.points;
    const isShifted = curve.blur > 0 && isUsable(last, view, options, 1 + 1e-6);
    return isShifted ? extend(curve, last, view, options) : draw(curve, view, options);
}

/**
 * Linie, solange sich der Ausschnitt bewegt. Sind die Werte teuer wie die Ableitungen von
 * max(sin x; cos x), bleibt auch beim Vergrößern erst einmal stehen, was schon gezeichnet ist.
 */
export function movingLineOf(
    curve: Curve,
    view: Viewport,
    options: SampleOptions,
): readonly SamplePoint[] {
    const last = drawn.get(curve);
    const isKept =
        last !== undefined && isSlow(curve) && isUsable(last, view, options, MAX_MAGNIFICATION);
    return isKept ? extend(curve, last, view, options) : draw(curve, view, options);
}
