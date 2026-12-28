import { afterEach, describe, expect, it, vi } from 'vitest';
import { rowToText } from '../../src/core/curve/report.ts';
import { study, summarize, type Study } from '../../src/plot/study.ts';

// Eine Funktion, an der die Untersuchung unerwartet scheitert; die übrigen rechnen wie immer.
vi.mock('../../src/core/curve/discussion.ts', async (load) => {
    const original = await load<typeof import('../../src/core/curve/discussion.ts')>();
    return {
        ...original,
        discuss: ((plot, interval) => {
            if (plot.source === 'x^3') throw new RangeError('Stapel voll');
            return original.discuss(plot, interval);
        }) satisfies typeof original.discuss,
    };
});

const INTERVAL = { from: { value: -3, exact: null }, to: { value: 3, exact: null } };

const textOf = ({ reports }: Study, index: number): string =>
    (reports[index] ?? [])
        .flatMap(({ rows, empty }) => (rows.length === 0 ? [empty] : rows.map(rowToText)))
        .join('\n');

afterEach(() => {
    vi.restoreAllMocks();
});

describe('Untersuchung mehrerer Funktionen', () => {
    it('behält die Ergebnisse der übrigen, wenn eine scheitert', () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const result = study({ sources: ['x²-1', 'x^3'], ans: null, ...INTERVAL });
        expect(textOf(result, 0)).toContain('Nullstelle: N_1(−1 | 0)');
        expect(textOf(result, 1)).toBe('Die Untersuchung dieser Funktion ist gescheitert.');
        expect(result.discussions).toHaveLength(2);
        expect(result.intersections.length).toBeGreaterThan(0);
        expect(log).toHaveBeenCalledOnce();
        expect(summarize(result)).toBe(
            'Graph gezeichnet. Nicht jede Funktion ließ sich untersuchen.',
        );
    });

    it('meldet den Fehler, wenn nichts übrig bleibt', () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        expect(() => study({ sources: ['x^3'], ans: null, ...INTERVAL })).toThrow(
            'Keine der Funktionen',
        );
    });
});
