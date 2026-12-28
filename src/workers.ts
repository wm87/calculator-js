import fractalUrl from './fractal/worker.ts?worker&url';
import studyUrl from './plot/study-worker.ts?worker&url';

/** Ausschnitt der Trusted-Types-API; TypeScript kennt sie noch nicht. */
interface TrustedTypes {
    createPolicy(
        name: string,
        rules: { createScriptURL: (name: string) => string },
    ): { createScriptURL(name: string): string };
}

type WorkerName = 'fractal' | 'study';

const ADDRESSES: ReadonlyMap<string, string> = new Map<WorkerName, string>([
    ['fractal', fractalUrl],
    ['study', studyUrl],
]);

function addressOf(name: string): string {
    const address = ADDRESSES.get(name);
    if (address === undefined) throw new TypeError(`Unbekannter Worker: ${name}`);
    return address;
}

// Die Content-Security-Policy in vite.config.ts erlaubt Worker nur über diese Richtlinie. Sie nimmt
// Namen statt Adressen entgegen, eine fremde Datei lässt sich damit gar nicht erst nennen.
const { trustedTypes } = globalThis as { trustedTypes?: TrustedTypes };
const policy = trustedTypes?.createPolicy('fx-007-worker', { createScriptURL: addressOf });

export const startWorker = (name: WorkerName): Worker =>
    new Worker(policy?.createScriptURL(name) ?? addressOf(name), { type: 'module' });
