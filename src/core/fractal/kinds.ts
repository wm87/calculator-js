/** Iterationsvorschrift: z ↦ z^d + c oder eine nicht analytische Verwandte */
export type Family = 'burningShip' | 'cubic' | 'quadratic' | 'quartic' | 'tricorn';

/** In der Parameterebene ist jeder Punkt ein c, in der dynamischen Ebene ein Startwert z₀. */
export type Plane = 'dynamic' | 'parameter';

export interface Complex {
    readonly re: number;
    readonly im: number;
}

export interface Kind {
    readonly label: string;
    readonly family: Family;
    readonly plane: Plane;
    /** Gegenstück in der anderen Ebene */
    readonly partner: FractalName;
    /**
     * Übersicht: Mittelpunkt und Ausdehnung der kürzeren Bildseite. Parametermengen passen auch in ein
     * quadratisches Bild ganz hinein.
     */
    readonly home: Complex & { readonly span: number };
}

export type FractalName =
    | 'burningShip'
    | 'burningShipJulia'
    | 'julia'
    | 'mandelbrot'
    | 'multibrot3'
    | 'multibrot3Julia'
    | 'multibrot4'
    | 'multibrot4Julia'
    | 'tricorn'
    | 'tricornJulia';

const parameter = (
    label: string,
    family: Family,
    partner: FractalName,
    home: Kind['home'],
): Kind => ({ label, family, plane: 'parameter', partner, home });
const dynamic = (label: string, family: Family, partner: FractalName, span: number): Kind => ({
    label,
    family,
    plane: 'dynamic',
    partner,
    home: { re: 0, im: 0, span },
});

export const FRACTALS: Readonly<Record<FractalName, Kind>> = {
    mandelbrot: parameter('Mandelbrot', 'quadratic', 'julia', { re: -0.65, im: 0, span: 2.8 }),
    multibrot3: parameter('Multibrot z³', 'cubic', 'multibrot3Julia', { re: 0, im: 0, span: 2.8 }),
    multibrot4: parameter('Multibrot z⁴', 'quartic', 'multibrot4Julia', {
        re: -0.15,
        im: 0,
        span: 2.6,
    }),
    burningShip: parameter('Burning Ship', 'burningShip', 'burningShipJulia', {
        re: -0.45,
        im: 0.5,
        span: 3.2,
    }),
    tricorn: parameter('Tricorn', 'tricorn', 'tricornJulia', { re: -0.25, im: 0, span: 3.6 }),
    julia: dynamic('Julia', 'quadratic', 'mandelbrot', 3.3),
    multibrot3Julia: dynamic('Julia z³', 'cubic', 'multibrot3', 2.6),
    multibrot4Julia: dynamic('Julia z⁴', 'quartic', 'multibrot4', 2.6),
    burningShipJulia: dynamic('Julia zum Burning Ship', 'burningShip', 'burningShip', 3.3),
    tricornJulia: dynamic('Julia zum Tricorn', 'tricorn', 'tricorn', 3.3),
};

export const FRACTAL_NAMES = Object.keys(FRACTALS) as readonly FractalName[];

export function isFractalName(name: string): name is FractalName {
    return Object.hasOwn(FRACTALS, name);
}

/** Grad des führenden Terms; er bestimmt, wie schnell eine Bahn ins Unendliche strebt. */
export function degreeOf(family: Family): number {
    if (family === 'cubic') return 3;
    return family === 'quartic' ? 4 : 2;
}

/** Bei z^d + c ist die Abbildung komplex differenzierbar, bei den übrigen nicht. */
export const isHolomorphic = (family: Family): boolean =>
    family === 'quadratic' || family === 'cubic' || family === 'quartic';
