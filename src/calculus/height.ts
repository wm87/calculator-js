import type { Subject } from '../core/calculus/reports.ts';
import type { Interval } from '../core/calculus/zeros.ts';
import {
    chooseHeight,
    extentOf,
    surveyCurve,
    type Curve,
    type Extent,
    type Survey,
} from '../core/curve/sampling.ts';
import { contentOf, findRegion, MOST, stripsOf } from './frame.ts';

/** Wählt den Abschnitt der y-Achse, in dem der Verlauf zu erkennen ist. */

/** Füllt der Verlauf weniger der Höhe bis zur x-Achse, sähe er wie eine waagerechte Linie aus. */
const SQUASHED = 0.15;
/** Ein schmaler Gipfel darf das Bild höchstens so weit in die Höhe ziehen. */
const MAX_STRETCH = 3;
/** So weit reicht das Bild für eine zweite Kurve mit Pol über f hinaus, gemessen an dessen Höhe. */
const BESIDE = 1.5;
/** Halbierungen, bis die Höhe einer Fläche genau genug feststeht */
const HALVINGS = 20;

const heightOf = ({ low, high }: Extent): number => high - low;

/** Ob die x-Achse im Bild den Verlauf nicht zusammendrückt */
function fitsAxis({ low, high }: Extent): boolean {
    const size = Math.max(Math.abs(low), Math.abs(high));
    const height = high - low;
    const isLevel = height <= 1e-9 * size;
    return isLevel || height >= SQUASHED * Math.max(size, height);
}

/** Gemeinsame Höhe; mit der x-Achse, sofern sie den Verlauf nicht zusammendrückt */
function unite(extents: readonly Extent[]): Extent {
    const own: Extent = {
        low: Math.min(...extents.map(({ low }) => low)),
        high: Math.max(...extents.map(({ high }) => high)),
    };
    return extents.length > 0 && !fitsAxis(own) ? own : chooseHeight(extents);
}

// --- Schmale Gipfel ------------------------------------------------------------------------------

/** Der Überblick, in dem schmale Gipfel wie ein Pol zählen */
function withoutSpikes(survey: Survey): Survey {
    const { lowest, highest, values } = survey;
    if (lowest === null || highest === null) return survey;
    const finite = values.filter(Number.isFinite).toSorted((a, b) => a - b);
    const middle = finite[Math.floor(finite.length / 2)] ?? 0;
    // Trifft höchstens eine Stichprobe die obere Hälfte eines Gipfels, ist er im Bild nur ein Strich.
    const isSpike = (peak: number): boolean =>
        peak !== middle &&
        finite.filter((value) => (value - middle) / (peak - middle) >= 0.5).length <= 1;
    return {
        ...survey,
        lowest: { ...lowest, isBounded: lowest.isBounded && !isSpike(lowest.value) },
        highest: { ...highest, isBounded: highest.isBounded && !isSpike(highest.value) },
    };
}

const hasPole = ({ lowest, highest }: Survey): boolean =>
    lowest?.isBounded === false || highest?.isBounded === false;

// --- Flächen -------------------------------------------------------------------------------------

/** Spanne, in der fast die ganze Fläche liegt; nur ein schmaler Gipfel darf darüber hinausragen. */
function extentOfArea(curve: Curve, area: Interval): Extent | null {
    const survey = surveyCurve(curve, area.from, area.to);
    const extent = extentOf(survey);
    if (extent === null || hasPole(survey) || !hasPole(withoutSpikes(survey))) return extent;
    // Den Inhalt eines schmalen Gipfels zeigen erst die Werte aus seiner Nähe.
    const samples = findRegion(curve, area)?.samples ?? [];
    const total = contentOf(stripsOf(samples));
    let [low, high] = [0, Math.max(Math.abs(extent.low), Math.abs(extent.high))];
    for (let count = 0; count < HALVINGS; count += 1) {
        const middle = (low + high) / 2;
        if (contentOf(stripsOf(samples, middle)) >= MOST * total) high = middle;
        else low = middle;
    }
    return { low: Math.max(extent.low, -high), high: Math.min(extent.high, high) };
}

// --- Funktionen und Tangenten --------------------------------------------------------------------

/**
 * Spannen von f und der zweiten Kurve. Hat sie einen Pol, ist sie ohnehin nur zum Teil zu sehen;
 * dann soll neben ihr wenigstens f zu erkennen sein.
 */
function extentsOf(surveys: readonly Survey[]): readonly Extent[] {
    const [main, ...others] = surveys;
    const own = main === undefined ? null : extentOf(main);
    if (own === null) return others.flatMap((survey) => extentOf(survey) ?? []);
    const { low, high } = chooseHeight([own]);
    const reach = own.low === own.high ? Infinity : BESIDE * (high - low);
    const beside = others.flatMap((survey) => {
        const extent = extentOf(survey);
        if (extent === null || !hasPole(survey)) return extent ?? [];
        return {
            low: Math.max(extent.low, low - reach),
            high: Math.min(extent.high, high + reach),
        };
    });
    return [own, ...beside];
}

/** Sichtbare Höhe, wenn die Werte im Abschnitt `focus` ins Bild gehören */
export function chooseVisibleHeight(
    subject: Subject,
    focus: Interval,
    curves: readonly Curve[],
): Extent {
    if (subject.type === 'area') {
        // Eine Fläche reicht immer bis zur x-Achse.
        return chooseHeight(curves.flatMap((curve) => extentOfArea(curve, focus) ?? []));
    }
    const surveys = curves.map((curve) => surveyCurve(curve, focus.from, focus.to));
    const point = subject.type === 'tangent' ? [{ low: subject.y, high: subject.y }] : [];
    const whole = [...extentsOf(surveys), ...point];
    const calm = [...extentsOf(surveys.map(withoutSpikes)), ...point];
    const [all, most] = [unite(whole), unite(calm)];
    const isLevel = calm.every((extent) => heightOf(extent) === 0);
    return !isLevel && heightOf(all) > MAX_STRETCH * heightOf(most) ? most : all;
}
