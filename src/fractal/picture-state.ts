import { toAddress, type Picture } from '../core/fractal/address.ts';
import { toFixed } from '../core/fractal/fixed.ts';
import { FRACTAL_NAMES, FRACTALS, type FractalName } from '../core/fractal/kinds.ts';
import type { PaletteName } from '../core/fractal/palette.ts';
import type { FixedPoint } from '../core/fractal/reference.ts';
import { homeOf, magnification, roundPoint, type Region } from '../core/fractal/region.ts';
import type { Shading } from '../core/fractal/shading.ts';

/** Gerundet, damit genau diese Dezimalzahlen gelten und nicht die nächsten Gleitkommazahlen */
const DEFAULT_SEED = roundPoint({ re: toFixed(-0.8), im: toFixed(0.156) }, 1);

const homeRegions = (): Map<FractalName, Region> =>
    new Map(FRACTAL_NAMES.map((name) => [name, homeOf(name)]));

/** Was FRAC gerade zeigt. Jedes Fraktal behält seinen Ausschnitt, wenn ein anderes gewählt wird. */
export class PictureState implements Picture {
    fractal: FractalName = 'mandelbrot';
    /** Konstante c der Julia-Mengen */
    seed: FixedPoint = DEFAULT_SEED;
    palette: PaletteName = 'ocean';
    shading: Shading = 'smooth';
    #regions = homeRegions();

    get region(): Region {
        return this.#regions.get(this.fractal) ?? homeOf(this.fractal);
    }

    set region(region: Region) {
        this.#regions.set(this.fractal, region);
    }

    /** Mit diesem Ausschnitt erscheint ein Fraktal, sobald es gewählt wird. */
    prepare(fractal: FractalName, region: Region): void {
        this.#regions.set(fractal, region);
    }

    get isDynamic(): boolean {
        return FRACTALS[this.fractal].plane === 'dynamic';
    }

    get zoom(): number {
        return magnification(this.fractal, this.region);
    }

    /** Alles, was das Bild ausmacht, für einen Link */
    get address(): string {
        return toAddress(this);
    }

    get isInitial(): boolean {
        return this.address === new PictureState().address;
    }

    reset(): void {
        const { fractal, seed, palette, shading } = new PictureState();
        Object.assign(this, { fractal, seed, palette, shading });
        this.#regions = homeRegions();
    }
}
