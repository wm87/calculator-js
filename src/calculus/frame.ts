import type { Domain } from '../core/calculus/existence.ts';
import type { Interval } from '../core/calculus/zeros.ts';
import type { RealFunction } from '../core/curve/compile.ts';
import { extentOf, surveyCurve, type Curve, type Survey } from '../core/curve/sampling.ts';

/**
 * Wählt den Abschnitt der x-Achse, auf dem etwas zu sehen ist: um die Stelle oder die Grenzen der
 * Aufgabe herum und so breit, wie es der Maßstab der Funktion verlangt.
 */

/** Üblicher Ausschnitt um null; er gilt, solange f dort etwas zu zeigen hat. */
const USUAL: Interval = { from: -5, to: 5 };
const EVERYWHERE: Interval = { from: -Infinity, to: Infinity };

const widthOf = ({ from, to }: Interval): number => to - from;
const overlapOf = (a: Interval, b: Interval): number =>
    Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from));
const around = (x: number, reach: number): Interval => ({ from: x - reach, to: x + reach });
/** Der gemeinsame Teil zweier Intervalle */
export const within = (a: Interval, b: Interval): Interval => ({
    from: Math.max(a.from, b.from),
    to: Math.min(a.to, b.to),
});

// --- Definitionsbereich --------------------------------------------------------------------------

/** So viel des üblichen Ausschnitts muss zum Definitionsbereich gehören, damit er bleibt. */
const DEFINED_SHARE = 0.05;
/** Liegen zwei Stücke ähnlich weit links und rechts von null, zeigt ein Bild beide. */
const SIMILAR = 1.5;

const distanceOf = ({ from, to }: Interval): number => Math.max(0, from, -to);

/** Ausschnitt mit dem Definitionsbereich, der null am nächsten liegt */
function frameDomain(domain: Domain | null): Interval {
    const parts = (domain?.parts ?? []).filter((part) => widthOf(part) > 0);
    const defined = parts.reduce((total, part) => total + overlapOf(part, USUAL), 0);
    const usualWidth = widthOf(USUAL);
    const [nearest, ...others] = parts.toSorted((a, b) => distanceOf(a) - distanceOf(b));
    if (nearest === undefined || defined >= DEFINED_SHARE * usualWidth) return USUAL;
    const distance = distanceOf(nearest);
    const isMirrored = others.some(
        (part) => nearest.from * part.from < 0 && distanceOf(part) <= SIMILAR * distance,
    );
    if (isMirrored) return around(0, Math.max(USUAL.to, 1.6 * distance));
    const width = Math.min(widthOf(nearest), usualWidth);
    const margin = 0.1 * width;
    // Von einem langen Stück ist das Ende zu sehen, das null am nächsten liegt.
    return nearest.from >= 0
        ? { from: nearest.from - margin, to: nearest.from + width + margin }
        : { from: nearest.to - width - margin, to: nearest.to + margin };
}

// --- Maßstab der Funktion ------------------------------------------------------------------------

type Sample = Survey['samples'][number];

/** Abstände von der Mitte, in denen nach auffälligen Werten gesucht wird */
const SCALES = [8, 1e2, 1e3, 1e4, 1e6] as const;
/** Werte unter diesem Anteil des größten liegen im Bild fast auf der x-Achse. */
const NOTICEABLE = 0.1;
const MAX_ZOOMS = 8;

/** Abschnitt, auf dem f auffällige Werte hat */
export interface Region {
    readonly interval: Interval;
    /** Größe dieser Werte */
    readonly height: number;
    /** `false`, wenn dort ein Pol liegt */
    readonly isBounded: boolean;
    /** Alle dabei berechneten Werte, nach x geordnet */
    readonly samples: readonly Sample[];
}

const isFinitePoint = ({ y }: Sample): boolean => Number.isFinite(y);
const inOrder = (samples: readonly Sample[]): readonly Sample[] =>
    samples.filter(isFinitePoint).toSorted((a, b) => a.x - b.x);

const heightOf = ({ lowest, highest }: Survey): number =>
    Math.max(Math.abs(lowest?.value ?? 0), Math.abs(highest?.value ?? 0));
const riseOf = ({ lowest, highest }: Survey): number =>
    (highest?.value ?? 0) - (lowest?.value ?? 0);
/** Ob es auf dem Abschnitt keinen Pol gibt; winzige Werte neben einer Nullstelle sind keiner. */
const isBoundedOn = (survey: Survey): boolean =>
    [survey.lowest, survey.highest].every(
        (peak) => peak?.isBounded !== false || Math.abs(peak.value) < 0.5 * heightOf(survey),
    );

/** Größe der auffälligen Werte; neben einem Pol zählt, was dort in einem Bild zu sehen wäre. */
function typicalHeight(curve: Curve, surveys: readonly Survey[], bounds: Interval): number {
    const unbounded = surveys.find((survey) => !isBoundedOn(survey));
    if (unbounded === undefined) return Math.max(...surveys.map(heightOf));
    const pole = unbounded.samples
        .filter(isFinitePoint)
        .reduce((a, b) => (Math.abs(b.y) > Math.abs(a.y) ? b : a), { x: 0, y: 0 });
    const { from, to } = within(around(pole.x, SCALES[0]), bounds);
    const extent = extentOf(surveyCurve(curve, from, to));
    return extent === null ? 0 : Math.max(Math.abs(extent.low), Math.abs(extent.high));
}

/**
 * Bereich, in dem f auffällige Werte hat, etwa die Glocke einer Normalverteilung; `null`, wenn sie
 * bis ins Unendliche reichen wie bei sin(x) und x².
 */
export function findRegion(curve: Curve, bounds: Interval): Region | null {
    const { from, to } = bounds;
    const center = Number.isFinite(from) ? from : Number.isFinite(to) ? to : 0;
    const surveys = SCALES.map((scale) => within(around(center, scale), bounds)).map((part) =>
        surveyCurve(curve, part.from, part.to),
    );
    const height = typicalHeight(curve, surveys, bounds);
    if (!(height > 0) || !Number.isFinite(height)) return null;
    const isHigh = ({ y }: Sample): boolean => Math.abs(y) >= NOTICEABLE * height;
    let isBounded = surveys.every(isBoundedOn);
    let samples = inOrder(surveys.flatMap((survey) => survey.samples));
    let interval = bounds;
    for (let zoom = 0; zoom < MAX_ZOOMS; zoom += 1) {
        const [first, last] = [samples.findIndex(isHigh), samples.findLastIndex(isHigh)];
        const [start, end] = [samples[first]?.x, samples[last]?.x];
        if (start === undefined || end === undefined) return null;
        const isOpen =
            (first === 0 && !Number.isFinite(interval.from)) ||
            (last === samples.length - 1 && !Number.isFinite(interval.to));
        if (isOpen) return null;
        interval = {
            from: samples[first - 1]?.x ?? interval.from,
            to: samples[last + 1]?.x ?? interval.to,
        };
        if (end - start > 0.8 * widthOf(interval)) break;
        const survey = surveyCurve(curve, interval.from, interval.to);
        // Bei cos(1/x)/x² zeigt jede Vergrößerung noch höhere Gipfel, also ein Pol.
        isBounded &&= heightOf(survey) < 2 * height;
        samples = inOrder([...samples, ...survey.samples]);
    }
    return { interval, height, isBounded, samples };
}

/** Rand um einen Bereich, damit sein Auslaufen zu sehen ist */
function withMargin(interval: Interval, share: number): Interval {
    const margin = share * widthOf(interval);
    return { from: interval.from - margin, to: interval.to + margin };
}

// --- Funktion ------------------------------------------------------------------------------------

/** Kleinerer Anteil des Bilds, den ein Bereich füllt, wäre nur noch ein Strich. */
const THIN = 0.025;
/** Ändert sich f um einen kleineren Anteil seiner Größe, sieht es wie eine Konstante aus. */
const LEVEL = 0.1;

/** Der Bereich mit den größten Werten und nur so viel Auslauf, dass sie im Bild nicht untergehen */
function coreOf({ interval, height, samples }: Region): Interval {
    const isLarge = ({ y }: Sample): boolean => Math.abs(y) >= 0.5 * height;
    const from = samples.find(isLarge)?.x ?? interval.from;
    const to = samples.findLast(isLarge)?.x ?? interval.to;
    return within(interval, withMargin({ from, to }, 0.5));
}

/** Ausschnitt für eine Funktion ohne vorgegebene Stelle */
export function frameFunction(curve: Curve, domain: Domain | null): Interval {
    const frame = frameDomain(domain);
    const region = findRegion(curve, EVERYWHERE);
    if (region?.isBounded !== true) return frame;
    const { interval, height } = region;
    const survey = surveyCurve(curve, frame.from, frame.to);
    // Der größte Wert von x/(x² + 9) steht im üblichen Bild, auch wenn f erst weit draußen ausläuft.
    const isVisible =
        heightOf(survey) >= 0.5 * height &&
        riseOf(survey) >= LEVEL * heightOf(survey) &&
        widthOf(interval) >= THIN * widthOf(frame);
    return isVisible ? frame : withMargin(coreOf(region), 0.25);
}

// --- Fläche --------------------------------------------------------------------------------------

/** Dieser Anteil einer Fläche steht für das Ganze. */
export const MOST = 0.9;
/** So viel breiter darf der Bereich werden, damit die Ausläufer der Fläche dazukommen. */
const MAX_GROWTH = 4.5;
/** Füllt die Fläche weniger von dem Bild zwischen den Grenzen, zeigt es besser nur ihren Teil. */
const THIN_AREA = 0.05;
const AREA_MARGIN = 0.2;

interface Strip extends Interval {
    /** Inhalt zwischen Graph und x-Achse, die Höhe auf `limit` begrenzt */
    readonly content: number;
}

export function stripsOf(samples: readonly Sample[], limit = Infinity): readonly Strip[] {
    const clamp = ({ y }: Sample): number => Math.min(Math.abs(y), limit);
    return samples.slice(1).flatMap((b, index) => {
        const a = samples[index] ?? b;
        const width = b.x - a.x;
        // Mehrere Überblicke treffen auch dieselbe Stelle.
        if (width === 0) return [];
        return [{ from: a.x, to: b.x, content: ((clamp(a) + clamp(b)) / 2) * width }];
    });
}

export const contentOf = (strips: readonly Strip[]): number =>
    strips.reduce((total, { content }) => total + content, 0);

/** Bereich, der für die ganze Fläche stehen soll, und der Anteil, der darin liegt */
interface Coverage {
    readonly interval: Interval;
    readonly share: number;
}

/** Erweitert den Bereich nach außen, bis fast die ganze Fläche darin liegt oder er zu breit würde. */
function coverArea(curve: Curve, bounds: Interval, { interval, samples }: Region): Coverage {
    const widest = MAX_GROWTH * widthOf(interval);
    const surroundings = within(around((interval.from + interval.to) / 2, widest), bounds);
    const { samples: nearby } = surveyCurve(curve, surroundings.from, surroundings.to);
    const strips = stripsOf(inOrder([...samples, ...nearby]));
    const total = contentOf(strips);
    let { from, to } = interval;
    // Am Ende beider Stapel liegt der Streifen, der als nächster an den Bereich grenzt.
    const left = strips.filter((strip) => strip.to <= from);
    const right = strips.filter((strip) => strip.from >= to).toReversed();
    let content = total - contentOf(left) - contentOf(right);
    const heightAt = (strip: Strip | undefined): number =>
        strip === undefined ? -1 : strip.content / widthOf(strip);
    while (content < MOST * total) {
        const next = (heightAt(left.at(-1)) > heightAt(right.at(-1)) ? left : right).pop();
        if (next === undefined) break;
        const wider = { from: Math.min(from, next.from), to: Math.max(to, next.to) };
        if (widthOf(wider) > widest) break;
        ({ from, to } = wider);
        content += next.content;
    }
    return { interval: { from, to }, share: content / total };
}

/** Ausschnitt mit der ganzen Fläche; bei unendlichen Grenzen mit dem Teil, der ins Gewicht fällt */
export function frameArea(curve: Curve, area: Interval): Interval {
    if (area.from === area.to) return around(area.from, reachAt(curve, area.from, null));
    const region = findRegion(curve, area);
    const main = region === null ? null : coverArea(curve, area, region);
    const width = widthOf(area);
    if (Number.isFinite(width)) {
        const isThin =
            main !== null && main.share >= MOST && widthOf(main.interval) < THIN_AREA * width;
        return withMargin(isThin ? main.interval : area, AREA_MARGIN);
    }
    const [isStart, isEnd] = [Number.isFinite(area.from), Number.isFinite(area.to)];
    const usual = within(around(isStart ? area.from : isEnd ? area.to : 0, SCALES[0]), area);
    const { from, to } = main?.interval ?? usual;
    return withMargin({ from: isStart ? area.from : from, to: isEnd ? area.to : to }, AREA_MARGIN);
}

// --- Tangente ------------------------------------------------------------------------------------

const USUAL_REACH = 4;
/** Wächst f beim Verdoppeln der Breite stärker, verschwindet die Tangente neben der Kurve. */
const STEEP = 8 * (1 + 1e-9);
/** Wächst f kaum noch, sind schon viele Schwingungen oder die ganze Spitze im Bild. */
const SATURATED = 1.1;
/** Ändert sich f um einen kleineren Teil dessen, was die Tangente steigt, liegt es flach daneben. */
const COMPARABLE = 0.25;
const MAX_HALVINGS = 30;
const MAX_DOUBLINGS = 20;
/** Weicht f im Bild weniger von der Tangente ab, fallen beide Linien zusammen. */
const DISTINCT = 0.1;
/** Kleinere Abweichungen sind Rundungsreste einer Geraden. */
const STRAIGHT = 1e-9;

/**
 * Halbe Breite des Ausschnitts um eine Stelle: so weit, dass sich f von der Tangente löst, und so
 * eng, dass beide nebeneinander zu erkennen sind. `tangent` fehlt an Knicken.
 */
function reachAt(curve: Curve, x: number, tangent: RealFunction | null): number {
    const known = new Map<number, number>();
    const riseWithin = (reach: number): number => {
        const found = known.get(reach);
        if (found !== undefined) return found;
        const survey = surveyCurve(curve, x - reach, x + reach);
        const rise = isBoundedOn(survey) ? riseOf(survey) : Infinity;
        known.set(reach, rise);
        return rise;
    };
    const tangentWithin = (reach: number): number =>
        tangent === null ? 0 : Math.abs(tangent(x + reach) - tangent(x - reach));
    // Weit draußen liegen die Gleitkommazahlen für einen schmaleren Ausschnitt zu dicht.
    const smallest = 1e-9 * Math.abs(x);
    const usual = Math.max(USUAL_REACH, 1000 * smallest);
    const isSuitable = (reach: number): boolean => {
        const [half, quarter] = [riseWithin(reach / 2), riseWithin(reach / 4)];
        const isTame = half <= STEEP * quarter && half >= SATURATED * quarter;
        const isComparable = half >= COMPARABLE * tangentWithin(reach / 2);
        return half === 0 || (Number.isFinite(half) && isTame && isComparable);
    };
    let reach = usual;
    for (let count = 0; !isSuitable(reach); count += 1, reach /= 2) {
        if (count === MAX_HALVINGS || reach / 2 < smallest) return usual;
    }
    if (reach < usual || tangent === null) return reach;
    const deviationWithin = (wide: number): number => {
        const places = Array.from({ length: 101 }, (_, index) => x + wide * (index / 50 - 1));
        const values = places.map((place) => [curve.value(place), tangent(place)] as const);
        const finite = values.filter((pair) => pair.every(Number.isFinite));
        const all = finite.flat();
        const height = Math.max(...all) - Math.min(...all);
        return Math.max(0, ...finite.map(([y, line]) => Math.abs(y - line))) / height;
    };
    if (!(deviationWithin(reach) > STRAIGHT)) return reach;
    for (let count = 0; deviationWithin(reach) < DISTINCT; count += 1, reach *= 2) {
        if (count === MAX_DOUBLINGS || !isSuitable(2 * reach)) return usual;
    }
    return reach;
}

/** Ausschnitt um die Stelle einer Tangente; sie fehlt an Knicken und wenn sie senkrecht ist. */
export const frameTangent = (curve: Curve, x: number, tangent: RealFunction | null): Interval =>
    around(x, reachAt(curve, x, tangent));
