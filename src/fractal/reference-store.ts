import { toDouble } from '../core/fractal/fixed.ts';
import { FRACTALS } from '../core/fractal/kinds.ts';
import {
    MAX_DISTANCE,
    referenceBits,
    type Reference,
    type ReferenceRequest,
} from '../core/fractal/reference.ts';
import { pixelSize, type Size } from '../core/fractal/region.ts';
import { MAX_REFERENCE_LENGTH, type Scene } from '../core/fractal/scene.ts';
import type { StoredReference } from './messages.ts';
import type { Channel, Job, WorkerPool } from './worker-pool.ts';

/** Reserve an Stellen, damit beim Hineinzoomen nicht jedes Bild eine neue Referenz braucht */
const SPARE_DEPTH = 2 ** -24;
/** So viele Referenzen bleiben für spätere Bilder aufgehoben. */
const MAX_STORED = 4;

export interface ReferenceHandlers {
    readonly onReady: (stored: StoredReference) => void;
    readonly onFailure: (error: Error) => void;
}

interface Client extends ReferenceHandlers {
    readonly channel: Channel;
    readonly scene: Scene;
    readonly size: Size;
}

/** Bahn in Arbeit; mehrere Bilder einer Fahrt warten oft auf dieselbe. */
interface Order {
    readonly channel: Channel;
    readonly seedKey: string;
    readonly request: ReferenceRequest;
    readonly job: Job;
    /** Wer sie bestellt hat, bekommt sie ohne weitere Prüfung. */
    readonly owner: Client;
    readonly clients: Set<Client>;
}

type Candidate = Pick<Reference, 'bits' | 'family' | 'plane' | 'point'>;

const seedKeyOf = ({ fractal, seed }: Scene): string =>
    FRACTALS[fractal].plane === 'dynamic' ? `${seed.re},${seed.im}` : '';

function fits(candidate: Candidate, { region, fractal }: Scene, size: Size): boolean {
    const { family, plane, point, bits } = candidate;
    const kind = FRACTALS[fractal];
    const distance = Math.hypot(toDouble(region.re - point.re), toDouble(region.im - point.im));
    return (
        family === kind.family &&
        plane === kind.plane &&
        bits >= referenceBits(family, plane, pixelSize(region, size)) &&
        distance <= MAX_DISTANCE * region.span
    );
}

const expectedFrom = ({ family, plane, center, pixel }: ReferenceRequest): Candidate => ({
    family,
    plane,
    point: center,
    bits: referenceBits(family, plane, pixel),
});

/** Referenzbahnen der letzten Bilder */
export class ReferenceStore {
    readonly #pool: WorkerPool;
    readonly #stored: (StoredReference & { readonly seedKey: string })[] = [];
    readonly #orders = new Set<Order>();
    #lastKey = 0;

    constructor(pool: WorkerPool) {
        this.#pool = pool;
    }

    /** Besorgt eine passende Referenz. Der Rückgabewert bestellt sie wieder ab. */
    request(channel: Channel, scene: Scene, size: Size, handlers: ReferenceHandlers): () => void {
        const client = { ...handlers, channel, scene, size };
        this.#serve(client);
        return () => {
            this.#leave(client);
        };
    }

    /** Am schnellsten geht eine fertige Bahn, dann eine, an der schon gerechnet wird. */
    #serve(client: Client): void {
        const { channel, scene, size } = client;
        const seedKey = seedKeyOf(scene);
        const known = this.#stored.findLast(
            (entry) => entry.seedKey === seedKey && fits(entry.reference, scene, size),
        );
        if (known !== undefined) {
            client.onReady(known);
            return;
        }
        const pending = [...this.#orders].find(
            (order) =>
                order.channel === channel &&
                order.seedKey === seedKey &&
                fits(expectedFrom(order.request), scene, size),
        );
        if (pending === undefined) this.#order(client);
        else pending.clients.add(client);
    }

    #order(client: Client): void {
        const { channel, scene, size } = client;
        const { family, plane } = FRACTALS[scene.fractal];
        const { re, im, span } = scene.region;
        const request = {
            family,
            plane,
            center: { re, im },
            seed: scene.seed,
            span,
            pixel: pixelSize(scene.region, size) * SPARE_DEPTH,
            limit: MAX_REFERENCE_LENGTH,
        };
        const job = this.#pool.open(channel, (error) => {
            this.#orders.delete(order);
            for (const { onFailure } of order.clients) onFailure(error);
        });
        const order: Order = {
            channel,
            seedKey: seedKeyOf(scene),
            request,
            job,
            owner: client,
            clients: new Set([client]),
        };
        this.#orders.add(order);
        job.run('orbit', request, (reference) => {
            this.#complete(order, reference);
        });
    }

    #complete(order: Order, reference: Reference): void {
        this.#orders.delete(order);
        this.#lastKey += 1;
        const entry = { key: this.#lastKey, reference, seedKey: order.seedKey };
        this.#stored.push(entry);
        if (this.#stored.length > MAX_STORED) this.#stored.shift();
        for (const client of order.clients) {
            // Die Referenz kann neben der Bildmitte liegen, dann ist sie für andere zu weit weg.
            if (client === order.owner || fits(reference, client.scene, client.size)) {
                client.onReady(entry);
            } else this.#serve(client);
        }
    }

    #leave(client: Client): void {
        for (const order of this.#orders) {
            if (!order.clients.delete(client) || order.clients.size > 0) continue;
            this.#orders.delete(order);
            order.job.cancel();
        }
    }
}
