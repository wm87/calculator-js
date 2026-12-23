import { findComponent } from '../core/fractal/nucleus.ts';
import type { PerturbationPlan } from '../core/fractal/perturbation.ts';
import { analysePoint } from '../core/fractal/point.ts';
import { computeReference, type Reference } from '../core/fractal/reference.ts';
import { computeTile, createSampler, hasNoHoles, planFor } from '../core/fractal/scene.ts';
import { MAX_REFERENCES, type Request, type TileTask } from './messages.ts';

const references = new Map<number, Reference>();
let current: { readonly id: string; readonly plan: PerturbationPlan } | null = null;

/** Die Tabelle der Abkürzungen gilt für ein ganzes Bild und wird nur einmal aufgebaut. */
function planOf({ reference }: TileTask): PerturbationPlan | null {
    if (reference === null) return null;
    const id = `${reference.key}:${reference.reach}`;
    if (current?.id !== id) {
        const source = references.get(reference.key);
        if (source === undefined) throw new Error(`Referenz ${reference.key} fehlt`);
        current = { id, plan: planFor(source, reference.reach) };
    }
    return current.plan;
}

addEventListener('message', ({ data }: MessageEvent<Request>) => {
    switch (data.type) {
        case 'reference': {
            references.set(data.key, data.reference);
            const [oldest] = references.keys();
            if (references.size > MAX_REFERENCES && oldest !== undefined) references.delete(oldest);
            return;
        }
        case 'orbit': {
            const reference = computeReference(data.input);
            postMessage(reference);
            return;
        }
        case 'tile': {
            const { scene, size, tile, shift, limit } = data.input;
            const sampler = createSampler(scene, size, limit, planOf(data.input));
            const values = computeTile(sampler, tile, shift, hasNoHoles(scene.fractal));
            postMessage(values, { transfer: [values.buffer] });
            return;
        }
        case 'search': {
            const { family, centers, radius, limit } = data.input;
            postMessage(findComponent(family, centers, radius, limit));
            return;
        }
        case 'point': {
            const { fractal, point, seed, pixel, limit } = data.input;
            postMessage(analysePoint(fractal, point, seed, pixel, limit));
        }
    }
});
