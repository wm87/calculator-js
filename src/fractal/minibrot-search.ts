import type { Component } from '../core/fractal/nucleus.ts';
import { regionAround } from '../core/fractal/point.ts';
import { createRegion, magnification, writeZoom, type Region } from '../core/fractal/region.ts';
import type { RenderRun } from './render-run.ts';
import type { Job, WorkerPool } from './worker-pool.ts';

const SEARCH_LIMIT = 100_000;
const SEARCHING = 'Suche nach einem Minibrot …';

export interface SearchHandlers {
    readonly showMessage: (text: string) => void;
    /** Nimmt die Meldung zurück, wenn sie noch dasteht. */
    readonly dropMessage: (text: string) => void;
    /** Fährt zum Fund; das beendet selbst jede Suche. */
    readonly onFound: (region: Region) => void;
}

export interface MinibrotSearch {
    /** Durchsucht ein fertiges Bild. */
    readonly start: (run: RenderRun) => void;
    /** Beendet eine Suche, deren Bild nicht mehr zu sehen ist. */
    readonly stop: () => void;
}

/** Die Suche beweist nicht, dass es nichts Größeres gibt; so steht es auch da. */
function describe({ isPrimitive, period }: Component, zoom: string): string {
    const kind = isPrimitive
        ? 'Minibrot'
        : 'Kein freies Minibrot gefunden (numerisch gesucht), Knospe';
    return `${kind} der Periode ${period}, ${zoom}`;
}

export function createMinibrotSearch(
    pool: WorkerPool,
    { showMessage, dropMessage, onFound }: SearchHandlers,
): MinibrotSearch {
    let job: Job | null = null;
    const stop = (): void => {
        job?.cancel();
        job = null;
        dropMessage(SEARCHING);
    };
    return {
        stop,
        start: ({ scene: { fractal, region }, size }) => {
            stop();
            showMessage(SEARCHING);
            job = pool.open('search', (error) => {
                job = null;
                showMessage('Die Suche ist gescheitert.');
                console.error('Suche fehlgeschlagen:', error);
            });
            job.run('search', { fractal, region, size, limit: SEARCH_LIMIT }, (component) => {
                job = null;
                if (component === null) {
                    showMessage(
                        'Keines gefunden (numerisch gesucht). Näher an den Rand gehen hilft.',
                    );
                    return;
                }
                const { span, ...center } = regionAround(fractal, component);
                const target = createRegion(center, span);
                onFound(target);
                // Erst danach: Die Fahrt räumt weg, was über das vorige Bild dastand.
                showMessage(describe(component, writeZoom(magnification(fractal, target))));
            });
        },
    };
}
