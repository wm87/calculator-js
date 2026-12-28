import { exactDecimals, formatFixed, parseFixed, type Fixed } from './fixed.ts';
import { FRACTALS, isFractalName } from './kinds.ts';
import { isPaletteName, type PaletteName } from './palette.ts';
import type { FixedPoint } from './reference.ts';
import { createRegion, decimalsFor } from './region.ts';
import type { Scene } from './scene.ts';
import { isShading, type Shading } from './shading.ts';

/** Alles, was ein Bild ausmacht und sich als Link weitergeben lässt */
export interface Picture extends Scene {
    readonly palette: PaletteName;
    readonly shading: Shading;
}

/** Schon die letzte Stelle der Julia-Konstante entscheidet, ob die Menge zusammenhängt. */
const writeExactly = (value: Fixed): string => formatFixed(value, exactDecimals(value));

export function toAddress({ fractal, region, seed, palette, shading }: Picture): string {
    const decimals = decimalsFor(region.span);
    const parameters = new URLSearchParams({
        f: fractal,
        re: formatFixed(region.re, decimals),
        im: formatFixed(region.im, decimals),
        d: String(region.span),
        ...(FRACTALS[fractal].plane === 'dynamic' && {
            cre: writeExactly(seed.re),
            cim: writeExactly(seed.im),
        }),
        p: palette,
        s: shading,
    });
    return parameters.toString();
}

/** Liest einen Link; fehlende oder unlesbare Angaben ergeben `null`. */
export function parseAddress(address: string): Picture | null {
    const parameters = new URLSearchParams(address);
    const read = (name: string): string => parameters.get(name) ?? '';
    const readPoint = (re: string, im: string): FixedPoint | null => {
        const [x, y] = [parseFixed(read(re)), parseFixed(read(im))];
        return x === null || y === null ? null : { re: x, im: y };
    };
    const [fractal, palette, shading] = [read('f'), read('p'), read('s')];
    const [center, span] = [readPoint('re', 'im'), Number(read('d'))];
    if (!isFractalName(fractal) || center === null || !(span > 0)) return null;
    const seed = readPoint('cre', 'cim');
    if (FRACTALS[fractal].plane === 'dynamic' && seed === null) return null;
    return {
        fractal,
        region: createRegion(center, span),
        seed: seed ?? { re: 0n, im: 0n },
        palette: isPaletteName(palette) ? palette : 'ocean',
        shading: isShading(shading) ? shading : 'smooth',
    };
}
