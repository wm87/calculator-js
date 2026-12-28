import { describe, expect, it } from 'vitest';
import type { FractalName } from '../../src/core/fractal/kinds.ts';
import { analysePoint } from '../../src/core/fractal/point.ts';
import { drawOrbit, explainPoint, factsOf, summarize } from '../../src/fractal/point-panel.ts';
import { at, ORIGIN } from '../core/fractal/oracle.ts';

/** Angaben unter dem Reiter „Punkt“, nach ihrer Beschriftung */
function describePoint(fractal: FractalName, re: string, im: string, seed = ORIGIN) {
    const report = analysePoint(fractal, at(re, im), seed, 2.6 / 500, 50_000);
    return {
        facts: new Map(factsOf(report, 10)),
        summary: summarize(report),
        steps: explainPoint(report).textContent,
    };
}

describe('Angaben zu einem Punkt', () => {
    it('misst die Größe einer Komponente am Hauptkörper', () => {
        // Der Kreis um −1 hat den Durchmesser ½, die Kardioide auf der reellen Achse die Länge 1.
        expect(describePoint('mandelbrot', '-1', '0').facts.get('Größe')).toBe(
            '≈ 0.5 des Hauptkörpers',
        );
        expect(describePoint('mandelbrot', '-1.7549', '0').facts.get('Größe')).toBe(
            '≈ 0.019 des Hauptkörpers',
        );
    });

    it('nennt eine untere Schranke für den Abstand nur bei zusammenhängenden Mengen', () => {
        const dust = describePoint('julia', '0.01', '0', at('1')).facts;
        expect(dust.get('Julia-Menge')).toBe('zerfällt in Staub, 0 entkommt');
        expect(dust.get('Abstand zum Rand')).toBe('höchstens 2.01');
        // Bei c = 0 sind die Schranken 3/8 und 4·ln 2 = 2.7726, beide mit kleinem Zuschlag nach außen.
        const disc = describePoint('julia', '2', '0').facts;
        expect(disc.get('Abstand zum Rand')).toBe('zwischen 0.374 und 2.78');
    });

    it('rundet die Schranken für den Abstand nach außen', () => {
        // Links von der Spitze −2 ist der Abstand genau −2 − c, hier 1.4979·10⁻⁶. Die untere
        // Schranke 1.4963·10⁻⁶ läge auf 1.5·10⁻⁶ gerundet schon darüber.
        const tip = describePoint('mandelbrot', '-2.0000014979183653', '0').facts;
        expect(tip.get('Abstand zum Rand')).toBe('zwischen 1.49·10⁻⁶ und 6·10⁻⁶');
    });

    it.each(['1000', '1e60'])('entscheidet auch weit draußen, bei c = %s', (size) => {
        const { facts, summary, steps } = describePoint('mandelbrot', size, '0');
        expect(facts.get('Ergebnis')).toBe('nicht in der Menge');
        expect(facts.get('Julia-Menge')).toBe('zerfällt in Staub, 0 entkommt');
        expect(summary).toContain('c entkommt');
        expect(steps).not.toMatch(/Infinity|NaN/);
        const report = analysePoint('mandelbrot', at(size), ORIGIN, 2.6 / 500, 100);
        const path = drawOrbit(report, 3).querySelector('polyline')?.getAttribute('points') ?? '';
        const places = path.split(/[ ,]/).map(Number);
        // 0, c und c² + c
        expect(places).toHaveLength(6);
        expect(places.every(Number.isFinite)).toBe(true);
    });

    it('nennt den Betrag beim Entkommen gerundet, unter dem Bild wie im Beweis', () => {
        // |c² + c| = 2.3647086…, von Hand aus −0.27427 − 2.34875i
        const { facts, summary } = describePoint('mandelbrot', '-1.5781', '1.0893');
        expect(summary).toBe('c entkommt: |z₂| ≈ 2.365');
        expect(facts.get('Beweis')).toBe('|z₂| ≈ 2.36471 ist zu groß');
    });

    it('schreibt auch ein Potential, das für eine Gleitkommazahl zu klein ist', () => {
        const { facts } = describePoint('mandelbrot', '-0.75', '0.002');
        expect(facts.get('Potential')).toMatch(/^≈ 2\.07\d*·10⁻⁴⁷³$/);
        expect(describePoint('mandelbrot', '4', '0').facts.get('Potential')).toBe('≈ 1.50035');
    });

    it('zählt Punkte genau auf dem Rand des Hauptkörpers zur Menge', () => {
        const { facts, summary, steps } = describePoint('mandelbrot', '0.25', '0');
        expect(summary).toBe('c liegt in der Menge, auf ihrem Rand');
        // 0 selbst liegt im parabolischen Becken, also im Inneren der ausgefüllten Julia-Menge.
        const basin = describePoint('julia', '0', '0', at('0.25'));
        expect(basin.summary).toBe('z₀ liegt in der ausgefüllten Julia-Menge');
        expect(facts.get('Ergebnis')).toBe('in der Menge, auf ihrem Rand');
        expect(facts.get('Julia-Menge')).toBe('zusammen\u00ADhängend, 0 bleibt beschränkt');
        expect(steps).toContain('neutral');
        const { facts: siegel, steps: reason } = describePoint(
            'mandelbrot',
            '-0.390540870218',
            '-0.586787907347',
        );
        expect(siegel.get('Ergebnis')).toBe('nach 50000 Schritten nicht entschieden');
        expect(reason).toContain('nur sehr langsam angezogen');
    });
});
