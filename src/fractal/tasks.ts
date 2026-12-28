import { analysePoint } from '../core/fractal/point.ts';
import { computeReference, type Reference } from '../core/fractal/reference.ts';
import { computeTile, createSampler, hasNoHoles, planFor } from '../core/fractal/scene.ts';
import { findComponent } from '../core/fractal/search.ts';
import type { Request, TileTask } from './messages.ts';

type Plan = ReturnType<typeof planFor>;

export interface Outcome {
    readonly result: unknown;
    /** Speicher, der ohne Kopie übergeben wird */
    readonly transfer: Transferable[];
}

/** Die Rechenseite eines Workers mit den Referenzen, die er gerade kennt. */
export function createTaskRunner(): (request: Request) => Outcome | null {
    const references = new Map<number, Reference>();
    let current: { readonly key: number; readonly reach: number; readonly plan: Plan } | null =
        null;

    /** Die Tabelle der Abkürzungen gilt für ein ganzes Bild und wird nur einmal aufgebaut. */
    const planOf = ({ reference }: TileTask): Plan | null => {
        if (reference === null) return null;
        const { key, reach } = reference;
        if (current?.key !== key || current.reach !== reach) {
            const source = references.get(key);
            if (source === undefined) throw new Error(`Referenz ${key} fehlt`);
            current = { key, reach, plan: planFor(source, reach) };
        }
        return current.plan;
    };

    const only = (result: unknown): Outcome => ({ result, transfer: [] });

    return (request) => {
        switch (request.type) {
            case 'reference':
                references.set(request.key, request.reference);
                return null;
            case 'forget':
                references.delete(request.key);
                if (current?.key === request.key) current = null;
                return null;
            case 'orbit':
                return only(computeReference(request.input));
            case 'tile': {
                const { scene, size, tile, shift, limit } = request.input;
                const sampler = createSampler(scene, size, limit, planOf(request.input));
                const values = computeTile(sampler, tile, shift, hasNoHoles(scene.fractal));
                return { result: values, transfer: [values.buffer] };
            }
            case 'search': {
                const { fractal, region, size, limit } = request.input;
                return only(findComponent(fractal, region, size, limit));
            }
            case 'point': {
                const { fractal, point, seed, pixel, limit } = request.input;
                return only(analysePoint(fractal, point, seed, pixel, limit));
            }
        }
    };
}
