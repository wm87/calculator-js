import { parseFixed } from './fixed.ts';
import { FRACTALS, type FractalName } from './kinds.ts';
import type { FixedPoint } from './reference.ts';
import { createRegion, homeOf, type Region } from './region.ts';

export interface Place {
    readonly label: string;
    readonly fractal: FractalName;
    readonly region: Region;
    readonly seed?: FixedPoint;
}

function point(re: string, im: string): FixedPoint {
    const [x, y] = [parseFixed(re), parseFixed(im)];
    if (x === null || y === null) throw new Error(`Ungültige Koordinate: ${re}, ${im}`);
    return { re: x, im: y };
}

const place = (
    label: string,
    fractal: FractalName,
    re: string,
    im: string,
    span: number,
): Place => ({ label, fractal, region: createRegion(point(re, im), span) });

const juliaPlace = (label: string, fractal: FractalName, re: string, im: string): Place => ({
    label,
    fractal,
    region: homeOf(fractal),
    seed: point(re, im),
});

export const PLACES: readonly Place[] = [
    place('Seepferdchental', 'mandelbrot', '-0.7463', '0.1102', 0.005),
    place('Elefantental', 'mandelbrot', '0.2925', '0.0149', 0.012),
    place('Dreifachspirale', 'mandelbrot', '-0.0892', '0.6553', 0.0025),
    place('Mini-Mandelbrot', 'mandelbrot', '-1.7605', '0', 0.05),
    place('Tiefe Spirale', 'mandelbrot', '-0.743643887037151', '0.13182590420533', 4e-9),
    place(
        'Versteckte Spirale',
        'mandelbrot',
        '-0.743643887037158704752191506114774',
        '0.131825904205311970493132056385139',
        1e-24,
    ),
    // Misiurewicz-Punkt: in jeder Tiefe derselbe Anblick, nur gedreht
    place('Selbstähnlich bei i', 'mandelbrot', '0', '1', 1e-200),
    place('Dreizack', 'multibrot3', '0.42', '0.62', 0.16),
    place('Armada', 'burningShip', '-1.762', '0.028', 0.07),
    place('Dreieck im Tricorn', 'tricorn', '-1.7605', '0', 0.09),
    juliaPlace('Douady-Kaninchen', 'julia', '-0.123', '0.745'),
    juliaPlace('Dendrit', 'julia', '0', '1'),
    juliaPlace('Siegel-Scheibe', 'julia', '-0.390540870218', '-0.586787907347'),
    juliaPlace('Galaxien', 'julia', '0.355', '0.355'),
    juliaPlace('Sternenstaub', 'julia', '-0.70176', '-0.3842'),
    juliaPlace('Kubische Blüten', 'multibrot3Julia', '-0.12', '0.77'),
];

/** Orte eines Fraktals, in der Reihenfolge des Verzeichnisses */
export const placesOf = (name: FractalName): readonly Place[] =>
    PLACES.filter(({ fractal }) => fractal === name && Object.hasOwn(FRACTALS, fractal));
