import type * as FastCheck from 'fast-check';
import { vi } from 'vitest';

/** So oft mehr Fälle als im gewöhnlichen Lauf */
const FACTOR = 10;
/** Voreinstellung von fast-check */
const DEFAULT_RUNS = 100;
/** So lange sucht eine Eigenschaft höchstens; einige Tests haben ein eigenes Limit von 120 s. */
const LIMIT_MS = 60_000;

// Jeder Lauf sucht neue Fälle, auch in Tests mit eigenem Startwert; bei einem Fehlschlag nennt
// fast-check den benutzten. Viele Tests legen außerdem ihre Zahl der Fälle selbst fest. Für beide
// gölte `configureGlobal` nicht.
vi.mock('fast-check', async (importOriginal) => {
    const original = await importOriginal<typeof FastCheck>();
    const assert = <Ts>(
        property: FastCheck.Property<Ts>,
        options: FastCheck.Parameters<Ts> = {},
    ): Promise<void> => {
        const seed = Math.floor(Math.random() * 2 ** 32);
        const numRuns = FACTOR * (options.numRuns ?? DEFAULT_RUNS);
        return original.assert(property, { ...options, seed, numRuns });
    };
    original.installGlobalPlugin(original.interruptAfterTimeLimit(LIMIT_MS));
    return { ...original, assert };
});
