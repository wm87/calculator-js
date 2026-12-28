import { describe, expect, it } from 'vitest';
import { OPEN } from '../../../src/core/fractal/codes.ts';
import { toFixed } from '../../../src/core/fractal/fixed.ts';
import { describeImage, type RunReport } from '../../../src/core/fractal/image-facts.ts';
import type { FractalName } from '../../../src/core/fractal/kinds.ts';
import { initialLimit, judge, type Choice, type Draft } from '../../../src/core/fractal/limit.ts';
import { homeOf, type Size } from '../../../src/core/fractal/region.ts';
import {
    computeTile,
    createSampler,
    hasNoHoles,
    type Scene,
} from '../../../src/core/fractal/scene.ts';
import { ORIGIN } from './oracle.ts';

const sceneOf = (fractal: FractalName, re: number, im: number, span: number): Scene => ({
    fractal,
    region: { re: toFixed(re), im: toFixed(im), span },
    seed: ORIGIN,
});

/** Durchläuft die Vorschau, bis ihre Grenze feststeht. */
function findLimit(scene: Scene, size: Size): Choice {
    const drafts: Draft[] = [];
    let limit = initialLimit(scene, null);
    for (;;) {
        const sampler = createSampler(scene, size, limit, null);
        const tile = { x: 0, y: 0, ...size };
        const isSolid = hasNoHoles(scene.fractal);
        const draft = { limit, values: computeTile(sampler, tile, { x: 0, y: 0 }, isSolid) };
        const next = judge(drafts, draft);
        if (typeof next !== 'number') return next;
        drafts.push(draft);
        limit = next;
    }
}

const REPORT: RunReport = {
    limit: 500,
    triedLimit: 500,
    gain: 0,
    duration: 1234,
    samples: 4,
    reference: null,
};

describe('Iterationsgrenze', () => {
    it.each([
        // Vorschau zu Bildern mit 432 × 333, 648 × 500 und 800 × 800 Bildpunkten
        { width: 54, height: 42 },
        { width: 81, height: 63 },
        { width: 100, height: 100 },
    ])('endet im chaotischen Burning Ship früh und bei $width × $height gleich', (size) => {
        const scene = sceneOf('burningShip', -0.45, 0.5, homeOf('burningShip').span / 2.56);
        const { draft, triedLimit, gain } = findLimit(scene, size);
        expect([draft.limit, triedLimit]).toEqual([12_336, 49_344]);
        expect(gain).toBeGreaterThan(0);
        expect(gain).toBeLessThan(0.015);
    });

    it('geht weiter, solange die nächste Stufe mehr entscheidet als die vorige', () => {
        // Offen bleiben 64.1 %, 63.7 % und 61.9 %: Erst die zweite Vervierfachung lohnt sich.
        const scene = sceneOf(
            'burningShip',
            0.41312536856027077,
            -0.21162448401562103,
            0.0635962836615843,
        );
        const { draft, triedLimit } = findLimit(scene, { width: 54, height: 42 });
        expect([draft.limit, triedLimit]).toEqual([26_096, 26_096]);
    });

    it.each<[FractalName, number, number, number, number]>([
        // Die erste Stufe entscheidet nur 9 % der offenen Punkte, die übrigen fast alle.
        ['multibrot4', -0.20662419014508399, 0.5677369825937869, 0.0011362039986569851, 174_848],
        ['mandelbrot', -0.08064818167299034, 0.8276999467537036, 0.0031512364180389433, 157_376],
    ])('steigt in %s bei %d + %di, solange die Stufen mehr entscheiden', (...entry) => {
        const [fractal, re, im, span, expected] = entry;
        const { draft, triedLimit, gain } = findLimit(sceneOf(fractal, re, im, span), {
            width: 41,
            height: 32,
        });
        expect([draft.limit, triedLimit, gain]).toEqual([expected, expected, 0]);
        const open = draft.values.filter((value) => value === OPEN).length;
        expect(open / draft.values.length).toBeLessThan(0.1);
    });
});

describe('Kennzahlen des Bildes', () => {
    const size = { width: 4, height: 2 };
    const factOf = (label: string, values: number[], change: Partial<RunReport> = {}): string => {
        const facts = describeImage(
            new Float64Array(values),
            sceneOf('mandelbrot', -0.65, 0, 2.6),
            size,
            { ...REPORT, ...change },
        );
        return new Map(facts).get(label) ?? '–';
    };
    const VALUES = [-1, -1, -1, -2, 3, 4, 5, 60];

    it.each<[Partial<RunReport>, string]>([
        [{}, '500'],
        [{ triedLimit: 2000 }, '500; auch 2000 Schritte entscheiden in der Vorschau nichts'],
        [
            { triedLimit: 2000, gain: 0.0123 },
            '500; auch 2000 Schritte entscheiden in der Vorschau nur 1.23 % der Punkte mehr',
        ],
    ])('nennen mit %o die Grenze und was darüber liegt', (change, expected) => {
        expect(factOf('Iterationsgrenze', VALUES, change)).toBe(expected);
    });

    it('nennen eine Fläche, die offene Punkte mitzählt, nur als Obergrenze', () => {
        expect(factOf('Fläche im Bild', VALUES)).toMatch(/^≈ \d/);
        expect(factOf('Fläche im Bild', [-1, OPEN, OPEN, OPEN, 3, 4, 5, 60])).toMatch(
            /^höchstens ≈ \d/,
        );
        expect(factOf('Fläche im Bild', [1, 2, 3, 4, 5, 6, 7, 60])).toBe('–');
    });

    it('zählen Perioden und fassen seltene zusammen', () => {
        expect(factOf('Perioden', VALUES)).toBe('1 (75 %), 2 (25 %)');
        expect(factOf('Perioden', [-1, -1, -1, -2, -3, -4, -5, -6])).toBe(
            '1 (37.5 %), 2 (12.5 %), 3 (12.5 %), 4 (12.5 %) und 2 weitere',
        );
    });
});
