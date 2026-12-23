import { toDouble } from '../core/fractal/fixed.ts';
import { FRACTALS } from '../core/fractal/kinds.ts';
import { bitsFor, type Reference } from '../core/fractal/reference.ts';
import { pixelSize, type Size } from '../core/fractal/region.ts';
import { MAX_REFERENCE_LENGTH, type Scene } from '../core/fractal/scene.ts';
import { MAX_REFERENCES } from './messages.ts';
import type { Channel, WorkerPool } from './worker-pool.ts';

export interface StoredReference {
    readonly key: number;
    readonly reference: Reference;
}

/** Reserve an Stellen, damit beim Hineinzoomen nicht jedes Bild eine neue Referenz braucht */
const SPARE_DEPTH = 2 ** -24;
/** So weit darf eine Referenz neben dem Bild liegen, gemessen an dessen Ausdehnung. */
const MAX_DISTANCE = 1000;

/** Referenzbahnen der letzten Bilder; jede kennen auch alle Worker. */
export class ReferenceStore {
    readonly #pool: WorkerPool;
    readonly #stored: (StoredReference & { readonly seedKey: string })[] = [];
    #lastKey = 0;

    constructor(pool: WorkerPool) {
        this.#pool = pool;
    }

    get(channel: Channel, scene: Scene, size: Size, use: (stored: StoredReference) => void): void {
        const { family, plane } = FRACTALS[scene.fractal];
        const pixel = pixelSize(scene.region, size);
        const seedKey = plane === 'dynamic' ? `${scene.seed.re},${scene.seed.im}` : '';
        const known = this.#stored.findLast(
            (entry) => entry.seedKey === seedKey && this.#fits(entry.reference, scene, pixel),
        );
        if (known !== undefined) {
            use(known);
            return;
        }
        this.#pool.run(
            channel,
            'orbit',
            {
                family,
                plane,
                center: { re: scene.region.re, im: scene.region.im },
                seed: scene.seed,
                span: scene.region.span,
                pixel: pixel * SPARE_DEPTH,
                limit: MAX_REFERENCE_LENGTH,
            },
            (reference) => {
                this.#lastKey += 1;
                const entry = { key: this.#lastKey, reference, seedKey };
                this.#stored.push(entry);
                if (this.#stored.length > MAX_REFERENCES) this.#stored.shift();
                this.#pool.broadcast({ type: 'reference', key: entry.key, reference });
                use(entry);
            },
        );
    }

    #fits({ family, plane, point, bits }: Reference, scene: Scene, pixel: number): boolean {
        const { region, fractal } = scene;
        const kind = FRACTALS[fractal];
        const distance = Math.hypot(toDouble(region.re - point.re), toDouble(region.im - point.im));
        return (
            family === kind.family &&
            plane === kind.plane &&
            bits >= bitsFor(pixel) &&
            distance <= MAX_DISTANCE * region.span
        );
    }
}
