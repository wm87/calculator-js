import { describe, expect, it } from 'vitest';
import { parseConstant } from '../../../src/core/calculus/parse.ts';
import { fromTerm } from '../../../src/core/calculus/value.ts';
import { discuss, type Bounds } from '../../../src/core/curve/discussion.ts';
import { createPlotFunction } from '../../../src/core/curve/plot-function.ts';
import { reportDiscussion, rowToText } from '../../../src/core/curve/report.ts';

/** Bericht über das Intervall mit den Grenzen, wie sie in den Feldern stehen */
function linesOf(source: string, from: string, to: string): string[] {
    const ends = [
        fromTerm(parseConstant(from, 'von')),
        fromTerm(parseConstant(to, 'bis')),
    ] as const;
    const interval: Bounds = { from: ends[0].value, to: ends[1].value, ends };
    return reportDiscussion(discuss(createPlotFunction(source), interval)).flatMap(({ rows }) =>
        rows.map(rowToText),
    );
}

const TRENDS = /^(steigt|fällt|ist konstant):/;

describe('Eingegebene Grenzen', () => {
    it.each([
        ['sin(x)', '-2π', '2π', 'steigt: (−2·π; −(3·π)/2) ≈ (−6.28319; −4.71239)'],
        ['cos(x)', '-2π', '2π', 'fällt: (−2·π; −π) ≈ (−6.28319; −3.14159)'],
        ['tan(x)', '0', 'π/4', 'steigt: (0; π/4) ≈ (0; 0.785398)'],
        ['e^x', '0', 'ln(2)', 'steigt: (0; ln(2)) ≈ (0; 0.693147)'],
        ['ln(x)', '1/e', 'e', 'steigt: (1/e; e) ≈ (0.367879; 2.71828)'],
        ['x²-3', '-√3', '√3', 'fällt: (−√(3); 0) ≈ (−1.73205; 0)'],
        ['3x-1', '1/3', '4/3', 'steigt: (1/3; 4/3) ≈ (0.333333; 1.33333)'],
        ['x', '-0.1', '0.3', 'steigt: (−1/10; 3/10) = (−0.1; 0.3)'],
    ])('stehen bei %s auf [%s; %s] im Verlauf', (source, from, to, expected) => {
        expect(linesOf(source, from, to).find((line) => TRENDS.test(line))).toBe(expected);
    });

    it.each([
        ['tan(x)', '0', 'π/4', '[0; 1]'],
        ['e^x', '0', 'ln(2)', '[1; 2]'],
        ['ln(x)', '1/e', 'e', '[−1; 1]'],
        ['x²-3', '-√3', '√3', '[−3; 0]'],
        ['x²-5', '-√5', '√5', '[−5; 0]'],
        ['9x²-1', '-1/3', '1/3', '[−1; 0]'],
        ['x³-3x', '-2π', '2π', '[6·π − 8·π^3; 8·π^3 − 6·π] ≈ [−229.201; 229.201]'],
        ['3x-1', '1/3', '4/3', '[0; 3]'],
        // Die Gleitkommazahl vor √3 liegt noch auf der Stufe darunter.
        ['floor(3x)', '1/3', '5/3', '{1; 2; 3; 4; 5}'],
        ['floor(x²)', '-√2', '√3', '{0; 1; 2; 3}'],
        ['sign(sin(x))', '-π', 'π', '{−1; 0; 1}'],
    ])('gehören bei %s auf [%s; %s] mit ihrem Wert zu %s', (source, from, to, expected) => {
        const lines = linesOf(source, from, to);
        expect(lines).toContain(`Werte im Intervall: ${expected}`);
        expect(lines.filter((line) => /offen|Unvollständig/.test(line))).toEqual([]);
    });

    it('sind auch als Sprung und Nullstelle nur einmal da', () => {
        const lines = linesOf('x mod √2', '-√2', '√2');
        expect(lines.filter((line) => line.startsWith('Sprungstelle'))).toHaveLength(3);
        expect(lines.filter((line) => line.startsWith('Nullstelle'))).toHaveLength(3);
        expect(lines.filter((line) => TRENDS.test(line))).toHaveLength(2);
    });

    it('gelten ohne genaue Angabe als die Dezimalzahl, die dasteht', () => {
        const report = reportDiscussion(discuss(createPlotFunction('x'), { from: 0.1, to: 2.5 }));
        expect(report.flatMap(({ rows }) => rows.map(rowToText))).toContain(
            'steigt: (1/10; 5/2) = (0.1; 2.5)',
        );
    });
});
