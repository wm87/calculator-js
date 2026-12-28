import { formatFixed, parseFixed, toDouble, toFixed, type Fixed } from './fixed.ts';
import { toSuperscript } from '../exact/decimal.ts';
import { FRACTALS, type FractalName } from './kinds.ts';
import type { FixedPoint } from './reference.ts';

/** Ausschnitt um einen Mittelpunkt; `span` ist die Ausdehnung der kürzeren Bildseite. */
export interface Region extends FixedPoint {
    readonly span: number;
}

export interface Size {
    readonly width: number;
    readonly height: number;
}

/** Noch tiefer unterschreiten Zwischenwerte den Bereich der Gleitkommazahlen. */
export const MIN_SPAN = 1e-250;
const MAX_SPAN = 16;
const MAX_CENTER = toFixed(4);
const ZOOM_FORMAT = new Intl.NumberFormat('de', {
    notation: 'compact',
    maximumSignificantDigits: 3,
    // Der Tausenderpunkt sähe hier wie das Dezimalzeichen aus.
    useGrouping: false,
});

export const isSamePoint = (a: FixedPoint, b: FixedPoint): boolean =>
    a.re === b.re && a.im === b.im;

const clamp = (value: number, minimum: number, maximum: number): number =>
    Math.min(maximum, Math.max(minimum, value));
const clampCenter = (value: Fixed): Fixed => {
    if (value > MAX_CENTER) return MAX_CENTER;
    return value < -MAX_CENTER ? -MAX_CENTER : value;
};

export function homeOf(name: FractalName): Region {
    const { re, im, span } = FRACTALS[name].home;
    return { re: toFixed(re), im: toFixed(im), span };
}

export const pixelSize = ({ span }: Region, { width, height }: Size): number =>
    span / Math.min(width, height);

/** Rechnet Bildkoordinaten (Ursprung links oben) in einen Punkt der komplexen Ebene um. */
export function pointAt(region: Region, size: Size, x: number, y: number): FixedPoint {
    const scale = pixelSize(region, size);
    return {
        re: region.re + toFixed((x - size.width / 2) * scale),
        im: region.im - toFixed((y - size.height / 2) * scale),
    };
}

/** Bildkoordinaten eines Punktes; auch weit außerhalb des Bildes ohne Verlust */
export function positionOf(
    region: Region,
    size: Size,
    { re, im }: FixedPoint,
): { readonly x: number; readonly y: number } {
    const scale = pixelSize(region, size);
    return {
        x: size.width / 2 + toDouble(re - region.re) / scale,
        y: size.height / 2 - toDouble(im - region.im) / scale,
    };
}

export function createRegion({ re, im }: FixedPoint, span: number): Region {
    return {
        re: clampCenter(re),
        im: clampCenter(im),
        span: clamp(span, MIN_SPAN, MAX_SPAN),
    };
}

export function pan(region: Region, size: Size, dx: number, dy: number): Region {
    const { width, height } = size;
    return createRegion(pointAt(region, size, width / 2 - dx, height / 2 - dy), region.span);
}

/** Vergrößert um `factor`; der Punkt unter (x, y) bleibt an seiner Stelle. */
export function zoomAt(region: Region, size: Size, x: number, y: number, factor: number): Region {
    const span = clamp(region.span / factor, MIN_SPAN, MAX_SPAN);
    const fixed = pointAt(region, size, x, y);
    const mirrored = { width: size.width, height: size.height };
    const center = pointAt({ ...fixed, span }, mirrored, size.width - x, size.height - y);
    return createRegion(center, span);
}

export const magnification = (name: FractalName, { span }: Region): number =>
    FRACTALS[name].home.span / span;
/** Umkehrung von `magnification` */
export const spanOf = (name: FractalName, zoom: number): number => FRACTALS[name].home.span / zoom;

/** `2.72×`, `650 Mio.×` oder `1.3·10²⁸×` */
export function writeZoom(zoom: number): string {
    if (zoom >= 1e12) {
        const [mantissa = '', exponent = '0'] = zoom.toExponential(1).split('e');
        return `${mantissa}·10${toSuperscript(Number(exponent))}×`;
    }
    return `${ZOOM_FORMAT.format(zoom).replace(',', '.')}×`;
}

/** So viele Nachkommastellen unterscheiden Punkte in diesem Ausschnitt. */
export const decimalsFor = (span: number): number => Math.max(4, Math.ceil(-Math.log10(span)) + 4);

/** Rundet auf die Stellen, die in diesem Ausschnitt zählen; so ist der angezeigte Punkt der gerechnete. */
export function roundPoint({ re, im }: FixedPoint, span: number): FixedPoint {
    const round = (value: Fixed): Fixed =>
        parseFixed(formatFixed(value, decimalsFor(span))) ?? value;
    return { re: round(re), im: round(im) };
}

/**
 * Der Ausschnitt mit den Stellen, die auch in der Adresse stehen. Bilder entstehen immer aus ihm:
 * Schon ein Bruchteil eines Bildpunkts kann die Iterationsgrenze ändern, und ein Link zeigte dann
 * ein anderes Bild.
 */
export const roundRegion = (region: Region): Region => ({
    ...roundPoint(region, region.span),
    span: region.span,
});

/** `−0.65 + 0.1i`, mit so vielen Stellen, wie der Ausschnitt braucht */
export function writePoint({ re, im }: FixedPoint, decimals: number): string {
    // Erst runden, dann das Zeichen wählen: Eine gerundete Null hat keines.
    const imaginary = formatFixed(im, decimals);
    const sign = imaginary.startsWith('-') ? '−' : '+';
    const real = formatFixed(re, decimals).replace('-', '−');
    return `${real} ${sign} ${imaginary.replace('-', '')}i`;
}

/**
 * Zwischenbild einer Fahrt von `from` nach `to`, `progress` läuft von 0 bis 1. Die Vergrößerung
 * wächst gleichmäßig, und der Zielpunkt wandert dabei ohne Sprung in die Mitte.
 */
export function interpolate(from: Region, to: Region, progress: number): Region {
    if (progress >= 1) return to;
    const span = from.span * (to.span / from.span) ** progress;
    const isInward = to.span <= from.span;
    const [anchor, start] = isInward ? [to, from] : [from, to];
    // Im größeren Bild zählt die Verschiebung, im kleineren wäre sie schon riesig.
    const rest = isInward ? 1 - progress : progress;
    const share = (rest * span) / start.span;
    // Der Anteil fällt auf 10⁻²⁵⁰; als Gleitkommazahl behält die Verschiebung alle Stellen.
    const shift = (a: Fixed, b: Fixed): Fixed => a + toFixed(toDouble(b - a) * share);
    return createRegion({ re: shift(anchor.re, start.re), im: shift(anchor.im, start.im) }, span);
}
