/** Fluchtzeit-Fraktale: Ausschnitt der komplexen Ebene, Iteration und Bildzeilen. */

export interface Complex {
    readonly re: number;
    readonly im: number;
}

/** Ausschnitt um einen Mittelpunkt; `span` ist die Ausdehnung der kürzeren Bildseite. */
export interface Region extends Complex {
    readonly span: number;
}

export interface Size {
    readonly width: number;
    readonly height: number;
}

export const FRACTALS = {
    mandelbrot: { label: 'Mandelbrot', home: { re: -0.65, im: 0, span: 2.6 } },
    julia: { label: 'Julia', home: { re: 0, im: 0, span: 2.6 } },
    burningShip: { label: 'Burning Ship', home: { re: -0.45, im: 0.5, span: 3 } },
    tricorn: { label: 'Tricorn', home: { re: -0.25, im: 0, span: 3.4 } },
} as const satisfies Record<string, { readonly label: string; readonly home: Region }>;

export type FractalName = keyof typeof FRACTALS;

export const FRACTAL_NAMES = Object.keys(FRACTALS) as readonly FractalName[];

export function isFractalName(name: string): name is FractalName {
    return Object.hasOwn(FRACTALS, name);
}

export interface Scene {
    readonly fractal: FractalName;
    readonly region: Region;
    /** Konstante c der Julia-Menge; für die übrigen Fraktale ohne Bedeutung. */
    readonly seed: Complex;
    readonly iterations: number;
}

/** Darunter liegen benachbarte Bildpunkte zu dicht für 64-Bit-Gleitkommazahlen. */
export const MIN_SPAN = 1e-12;
const MAX_SPAN = 16;
const MAX_CENTER = 4;
const MAX_ITERATIONS = 20_000;

/** Kennzeichnet Punkte, die innerhalb der Iterationsgrenze nicht entkommen. */
export const INSIDE = -1;

const ESCAPE_RADIUS_LOG2 = 8;
const ESCAPE_RADIUS_SQUARED = 2 ** (2 * ESCAPE_RADIUS_LOG2);

function clamp(value: number, minimum: number, maximum: number): number {
    return Math.min(maximum, Math.max(minimum, value));
}

export function pixelSize(region: Region, { width, height }: Size): number {
    return region.span / Math.min(width, height);
}

/** Rechnet Bildkoordinaten (Ursprung links oben) in einen Punkt der komplexen Ebene um. */
export function pointAt(region: Region, size: Size, x: number, y: number): Complex {
    const scale = pixelSize(region, size);
    return {
        re: region.re + (x - size.width / 2) * scale,
        im: region.im - (y - size.height / 2) * scale,
    };
}

export function pan(region: Region, size: Size, dx: number, dy: number): Region {
    const scale = pixelSize(region, size);
    return {
        re: clamp(region.re - dx * scale, -MAX_CENTER, MAX_CENTER),
        im: clamp(region.im + dy * scale, -MAX_CENTER, MAX_CENTER),
        span: region.span,
    };
}

/** Vergrößert um `factor`; der Punkt unter (x, y) bleibt an seiner Stelle. */
export function zoomAt(region: Region, size: Size, x: number, y: number, factor: number): Region {
    const span = clamp(region.span / factor, MIN_SPAN, MAX_SPAN);
    const fixed = pointAt(region, size, x, y);
    const scale = span / Math.min(size.width, size.height);
    return {
        re: clamp(fixed.re - (x - size.width / 2) * scale, -MAX_CENTER, MAX_CENTER),
        im: clamp(fixed.im + (y - size.height / 2) * scale, -MAX_CENTER, MAX_CENTER),
        span,
    };
}

export function magnification(fractal: FractalName, region: Region): number {
    return FRACTALS[fractal].home.span / region.span;
}

/** Je tiefer der Ausschnitt, desto mehr Iterationen braucht der Rand, um Struktur zu zeigen. */
export function iterationsFor(fractal: FractalName, region: Region, detail: number): number {
    const depth = Math.log2(Math.max(1, magnification(fractal, region)));
    return Math.min(MAX_ITERATIONS, Math.round((200 + 100 * depth) * detail));
}

/** Stufenlose Fluchtzeit, damit Farbverläufe keine Bänder bilden. */
function smoothEscape(iteration: number, radiusSquared: number): number {
    const excess = Math.log2(Math.log2(radiusSquared) / 2 / ESCAPE_RADIUS_LOG2);
    return Math.max(0, iteration + 1 - excess);
}

/** z → z² + c */
function escapeQuadratic(x: number, y: number, cx: number, cy: number, limit: number): number {
    let referenceX = x;
    let referenceY = y;
    let checkAt = 8;
    for (let iteration = 0; iteration < limit; iteration += 1) {
        const xx = x * x;
        const yy = y * y;
        if (xx + yy > ESCAPE_RADIUS_SQUARED) return smoothEscape(iteration, xx + yy);
        y = 2 * x * y + cy;
        x = xx - yy + cx;
        // Eine wiederkehrende Bahn entkommt nie. Das erspart im Inneren fast alle Iterationen.
        if (x === referenceX && y === referenceY) return INSIDE;
        if (iteration === checkAt) {
            checkAt *= 2;
            referenceX = x;
            referenceY = y;
        }
    }
    return INSIDE;
}

/** z → (|Re z| − i·|Im z|)² + c; das Vorzeichen stellt das „Schiff“ aufrecht dar. */
function escapeBurningShip(cx: number, cy: number, limit: number): number {
    let x = 0;
    let y = 0;
    for (let iteration = 0; iteration < limit; iteration += 1) {
        const xx = x * x;
        const yy = y * y;
        if (xx + yy > ESCAPE_RADIUS_SQUARED) return smoothEscape(iteration, xx + yy);
        y = cy - 2 * Math.abs(x * y);
        x = xx - yy + cx;
    }
    return INSIDE;
}

/** z → z̄² + c */
function escapeTricorn(cx: number, cy: number, limit: number): number {
    let x = 0;
    let y = 0;
    for (let iteration = 0; iteration < limit; iteration += 1) {
        const xx = x * x;
        const yy = y * y;
        if (xx + yy > ESCAPE_RADIUS_SQUARED) return smoothEscape(iteration, xx + yy);
        y = cy - 2 * x * y;
        x = xx - yy + cx;
    }
    return INSIDE;
}

/** Hauptkardioide und größter Kreis der Mandelbrot-Menge lassen sich ohne Iteration erkennen. */
function isInMainBody(cx: number, cy: number): boolean {
    const yy = cy * cy;
    const q = (cx - 0.25) ** 2 + yy;
    return q * (q + cx - 0.25) <= 0.25 * yy || (cx + 1) ** 2 + yy <= 0.0625;
}

/** Fluchtzeit eines Punktes oder `INSIDE`. */
export function escapeTime(
    { fractal, seed, iterations }: Pick<Scene, 'fractal' | 'iterations' | 'seed'>,
    re: number,
    im: number,
): number {
    switch (fractal) {
        case 'mandelbrot':
            return isInMainBody(re, im) ? INSIDE : escapeQuadratic(0, 0, re, im, iterations);
        case 'julia':
            return escapeQuadratic(re, im, seed.re, seed.im, iterations);
        case 'burningShip':
            return escapeBurningShip(re, im, iterations);
        case 'tricorn':
            return escapeTricorn(re, im, iterations);
    }
}

/** Fluchtzeiten der Bildzeilen `rowStart` bis ausschließlich `rowEnd`, zeilenweise. */
export function computeRows(
    scene: Scene,
    size: Size,
    rowStart: number,
    rowEnd: number,
): Float32Array<ArrayBuffer> {
    const scale = pixelSize(scene.region, size);
    const origin = pointAt(scene.region, size, 0.5, 0.5);
    const values = new Float32Array(size.width * (rowEnd - rowStart));
    let index = 0;
    for (let row = rowStart; row < rowEnd; row += 1) {
        const im = origin.im - row * scale;
        for (let column = 0; column < size.width; column += 1) {
            values[index] = escapeTime(scene, origin.re + column * scale, im);
            index += 1;
        }
    }
    return values;
}

export interface Place {
    readonly label: string;
    readonly fractal: FractalName;
    readonly region: Region;
    readonly seed?: Complex;
}

const JULIA_HOME = FRACTALS.julia.home;

export const PLACES: readonly Place[] = [
    {
        label: 'Seepferdchental',
        fractal: 'mandelbrot',
        region: { re: -0.7463, im: 0.1102, span: 0.005 },
    },
    {
        label: 'Elefantental',
        fractal: 'mandelbrot',
        region: { re: 0.2925, im: 0.0149, span: 0.012 },
    },
    {
        label: 'Dreifachspirale',
        fractal: 'mandelbrot',
        region: { re: -0.0892, im: 0.6553, span: 0.0025 },
    },
    {
        label: 'Mini-Mandelbrot',
        fractal: 'mandelbrot',
        region: { re: -1.7605, im: 0, span: 0.05 },
    },
    {
        label: 'Tiefe Spirale',
        fractal: 'mandelbrot',
        region: { re: -0.743643887037151, im: 0.13182590420533, span: 4e-9 },
    },
    {
        label: 'Douady-Kaninchen',
        fractal: 'julia',
        region: JULIA_HOME,
        seed: { re: -0.123, im: 0.745 },
    },
    { label: 'Dendrit', fractal: 'julia', region: JULIA_HOME, seed: { re: 0, im: 1 } },
    {
        label: 'Siegel-Scheibe',
        fractal: 'julia',
        region: JULIA_HOME,
        seed: { re: -0.391, im: -0.587 },
    },
    {
        label: 'Galaxien',
        fractal: 'julia',
        region: JULIA_HOME,
        seed: { re: 0.355, im: 0.355 },
    },
    {
        label: 'Sternenstaub',
        fractal: 'julia',
        region: JULIA_HOME,
        seed: { re: -0.70176, im: -0.3842 },
    },
    {
        label: 'Armada',
        fractal: 'burningShip',
        region: { re: -1.762, im: 0.028, span: 0.07 },
    },
];
