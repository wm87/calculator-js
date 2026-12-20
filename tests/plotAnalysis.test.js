import { describe, expect, it } from 'vitest';
import { analyzePlotSeries } from '../src/core/plotAnalysis.js';

describe('plotAnalysis', () => {
    it('findet Hoch- und Tiefpunkte sowie Nullstellen von sin(x)', () => {
        const res = analyzePlotSeries('sin(x)', -7, 7, { samples: 500 });
        const maxXs = res.extrema.filter((e) => e.kind === 'maximum').map((e) => e.x);
        const minXs = res.extrema.filter((e) => e.kind === 'minimum').map((e) => e.x);

        expect(maxXs.some((x) => Math.abs(x - Math.PI / 2) < 0.05)).toBe(true);
        expect(minXs.some((x) => Math.abs(x + Math.PI / 2) < 0.05)).toBe(true);
        expect(res.roots.some((r) => Math.abs(r.x) < 0.02)).toBe(true);
        expect(res.roots.find((r) => Math.abs(r.x) < 0.02)?.kind).toBe('sign-change');
    });

    it('erkennt Berühr-Nullstelle und Tiefpunkt bei x^2', () => {
        const res = analyzePlotSeries('x^2', -5, 5, { samples: 400 });
        expect(res.roots.find((r) => Math.abs(r.x) < 0.03)?.kind).toBe('touch');
        expect(res.extrema.some((e) => e.kind === 'minimum' && Math.abs(e.x) < 0.03)).toBe(true);
    });

    it('erkennt den Sattelpunkt bei x^3 ohne falsche Extrema', () => {
        const res = analyzePlotSeries('x^3', -4, 4, { samples: 400 });
        expect(res.saddlePoints.some((s) => Math.abs(s.x) < 0.05)).toBe(true);
        expect(res.extrema).toHaveLength(0);
    });

    it('meldet Pol-/Sprungstellen bei 1/x statt falscher Nullstellen', () => {
        const res = analyzePlotSeries('1/x', -5, 5, { samples: 400 });
        expect(res.discontinuities.some((d) => Math.abs(d.x) < 0.1)).toBe(true);
        expect(res.roots).toHaveLength(0);
    });
});
