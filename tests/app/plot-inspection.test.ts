import { describe, expect, it } from 'vitest';
import { parseConstant } from '../../src/core/calculus/parse.ts';
import { integer } from '../../src/core/calculus/term.ts';
import { fromTerm } from '../../src/core/calculus/value.ts';
import { createPlotFunction } from '../../src/core/curve/plot-function.ts';
import { describeValues } from '../../src/plot/inspection.ts';
import { describeRange } from '../../src/plot/range.ts';
import type { PlotLayers } from '../../src/plot/scene.ts';
import { crossingsOf, placesOf, study, type Place } from '../../src/plot/study.ts';

const range = { min: -10, max: 10, from: integer(-10), to: integer(10) };
const VALUE: PlotLayers = { first: false, second: false, tangent: false };
const ALL: PlotLayers = { first: true, second: true, tangent: true };

const describeAt = (source: string, x: string, layers = VALUE): string => {
    const functions = source.split(' ; ').map((part) => createPlotFunction(part));
    const place = fromTerm(parseConstant(x, 'x', null));
    return describeValues({ functions, range, ans: null }, layers, place).join(' · ');
};

describe('Werte an einer Stelle der Diskussion', () => {
    const [from, to] = [fromTerm(integer(1)), fromTerm(integer(4))];
    const showing = (...sources: string[]) => {
        const functions = sources.map((source) => createPlotFunction(source));
        const result = study({ sources, ans: null, from, to });
        const shown = ({ x, heights }: Place): string =>
            describeValues({ functions, range, ans: null }, VALUE, x, heights).join(' · ');
        return { result, shown };
    };

    // An der gerundeten Stelle bliebe von der Wurzel ein Rest von 10⁻⁵, auf der x-Achse liegt sie genau.
    it.each(['∛(x³-x-1)', 'min(abs(x³-x-1)^(1/5);5)', '(10^16·(x³-x-1))³'])(
        'stimmen bei %s mit der Liste überein',
        (source) => {
            const { result, shown } = showing(source);
            const [discussion] = result.discussions;
            const [zero] = discussion === undefined ? [] : placesOf(discussion, 0);
            expect(zero === undefined ? '' : shown(zero)).toBe('f(1.32472)≈0');
        },
    );

    it('gelten an einem Schnittpunkt für jede Funktion, die ihn trifft', () => {
        const { result, shown } = showing('x^x-10^2', '5', 'x', '5+2·(x^x-10^2-5)');
        const texts = crossingsOf(result).map(shown);
        const shared = texts.filter((written) => written.includes('f1(3.61865)≈5'));
        expect(shared).toHaveLength(3);
        for (const written of shared) {
            expect(written).toBe(
                'f1(3.61865)≈5 · f2(3.61865)≈5 · f3(3.61865)≈3.61865 · f4(3.61865)≈5',
            );
        }
    });
});

describe('Schnittpunkte mehrerer Paare an derselben Stelle', () => {
    it('behalten jeder die eigene Höhe', () => {
        const wave = 'min(abs(x³-x-1)^(1/5);5)';
        const sources = [wave, 'x³-x-1', `2·${wave}`];
        const [from, to] = [fromTerm(integer(1)), fromTerm(integer(2))];
        const result = study({ sources, ans: null, from, to });
        const places = crossingsOf(result);
        expect(places.length).toBeGreaterThan(2);
        for (const [index, { heights, y }] of places.entries()) {
            const functions = result.intersections[index]?.functions ?? [];
            expect(functions.map((own) => heights.get(own))).toEqual([y, y]);
        }
    });
});

describe('Werte an der Stelle x', () => {
    it.each([
        // Exakt steht nur, was genau so dasteht: Stelle und Wert.
        ['x²', '√2', 'f(√2)=2'],
        ['x³ − 3x', '-√3', 'f(−√3)=0'],
        ['sin(x)', 'π', 'f(π)=0'],
        // In Gleitkomma wäre 3 · 0,1 nicht 0,3 und 0,1² nicht 0,01.
        ['3x', '0.1', 'f(0.1)=0.3'],
        ['x²', '0.1', 'f(0.1)=0.01'],
        ['x²', '1E-7', 'f(1E−7)=1E−14'],
        ['floor(x²)/4', '3', 'f(3)=2.25'],
        ['x', '1.23456789012345', 'f(1.23456789012345)≈1.23457'],
        ['x/3', '1', 'f(1)≈0.333333'],
        ['ln(2)', '0', 'f(0)≈0.693147'],
        ['√2·x', '1/3', 'f(1/3)≈0.471405'],
        ['(1+1/x)^x', '1000', 'f(1000)≈2.71692'],
        ['e^x', '-1000', 'f(−1000)≈0'],
        ['1/(1+e^(e^x))', '100', 'f(100)≈0'],
        // In Gleitkomma ist 1 + 1/x hier genau 1.
        ['(1+1/x)^x', '1E60', 'f(1E+60)≈2.71828182845905'],
        ['(1+x)^(1/x)', '1E-60', 'f(1E−60)≈2.71828'],
        ['x·((1+1/x)^x-e)', '1E60', 'f(1E+60)≈−1.35914091422952'],
        // Ist die Stelle zu lang, steht auch sie gerundet da.
        ['x²', '(√2+√3)/7', 'f(0.449466)≈0.20202'],
        ['x² ; x', '1/2', 'f1(0.5)=0.25 · f2(0.5)=0.5'],
        // Die Lücke von |x|·√(x − 1) entsteht erst beim Umformen.
        ['√(x²·(x-1))+1', '0', 'f(0)=1'],
        ['ln(1+√(x²·(x-1)))', '0', 'f(0)=0'],
        // Hier steckt sie auch in der Bedingung des Logarithmus.
        ['ln(1+√(x^6·(x-6)))', '0', 'f(0)=0'],
        ['√((x²-2)²·(x-3))+x²', '√2', 'f(√2)=2'],
    ])('schreibt %s bei x = %s als %s', (source, x, written) => {
        expect(describeAt(source, x)).toBe(written);
    });

    it.each([
        ['tan(x)', 'π/2', 'f(π/2) nicht definiert'],
        ['1/x', '0', 'f(0) nicht definiert'],
        ['ln(x)', '-1', 'f(−1) nicht definiert'],
        ['floor(√x)', '-0.1', 'f(−0.1) nicht definiert'],
        ['1/(x−(√2+√3)/7)', '(√2+√3)/7', 'f(≈0.449466) nicht definiert'],
        ['1.05^x', '20000', 'f(20000) zu groß'],
        ['x^20000', '1.05', 'f(1.05) zu groß'],
        ['-e^(e^x)', '100', 'f(100) zu groß'],
        // Der Winkel ist zu groß, um ihn auszurechnen; einen Wert gibt es trotzdem.
        ['√(x+sin(x^x))', '5000', 'f(5000) nicht bestimmbar'],
        ['ln(x+cos(2^x))', '40000', 'f(40000) nicht bestimmbar'],
        ['1/(x+cos(2^x))', '40000', 'f(40000) nicht bestimmbar'],
        ['arcsin(sin(x^x)/2)', '5000', 'f(5000) nicht bestimmbar'],
        ['√(1-sin(1.5^x)²)', '60000', 'f(60000) nicht bestimmbar'],
        ['x^x/(x+1)^x', '1E14', 'f(100000000000000) nicht bestimmbar'],
        ['(1+1/x)^(x²)/e^x', '1E16', 'f(10000000000000000) nicht bestimmbar'],
        ['√(5-2^x)', '40000', 'f(40000) nicht definiert'],
        ['x^200!', '2', 'f(2) nicht bestimmbar'],
        ['200!·x', '1/2', 'f(0.5) zu groß'],
        // Die Wurzel ist hier 0, nur lässt sich das nicht beweisen.
        ['√((2^x-3)²·(x-3))+1', 'ln(3)/ln(2)', 'f(≈1.58496) nicht bestimmbar'],
        ['√((cosh(x)-2)²·(x-3))+1', 'ln(2+√3)', 'f(ln(√3 + 2)) nicht bestimmbar'],
    ])('sagt bei %s an der Stelle %s, warum kein Wert dasteht', (source, x, written) => {
        expect(describeAt(source, x)).toBe(written);
    });

    it.each([
        ['x²', '√2', 'f(√2)=2 · f′(√2)≈2.82843 · f″(√2)=2'],
        ['tan(x)', 'π', 'f(π)=0 · f′(π)=1 · f″(π)=0'],
        // Knick, senkrechte Tangente und Rand: Dort gibt es bewiesen keine Ableitung.
        ['abs(x)', '0', 'f(0)=0 · f′(0) nicht definiert · f″(0) nicht definiert'],
        ['√x', '0', 'f(0)=0 · f′(0) nicht definiert · f″(0) nicht definiert'],
        ['x·abs(x)', '0', 'f(0)=0 · f′(0)=0 · f″(0) nicht definiert'],
        // Dass der Betrag hier null ist, sieht man den Wurzeln nicht an.
        [
            'abs(x²-(1+√2)²)',
            '1+√2',
            'f(√2 + 1)=0 · f′(√2 + 1) nicht definiert · f″(√2 + 1) nicht definiert',
        ],
        [
            'abs(x²-(1+√2)²)^(3/2)',
            '1+√2',
            'f(√2 + 1)=0 · f′(√2 + 1)=0 · f″(√2 + 1) nicht definiert',
        ],
        ['√(x²·(x-1))', '0', 'f(0)=0 · f′(0) nicht bestimmbar · f″(0) nicht bestimmbar'],
        // Ohne exakte Ableitung bleibt offen, ob es sie gibt.
        ['floor(x)', '0', 'f(0)=0 · f′(0) nicht bestimmbar · f″(0) nicht bestimmbar'],
    ])('nennt zu %s bei x = %s auch die Ableitungen', (source, x, written) => {
        expect(describeAt(source, x, ALL)).toBe(written);
    });
});

describe('Intervall', () => {
    it.each([
        ['-2π', '√2', 'Intervall [−2·π; √2]'],
        ['0.1', '1.23456789012345', 'Intervall [0.1; 1.23456789012345]'],
        ['-1/3', '(√2+√3)/7', 'Intervall [−1/3; ≈ 0.449466338563]'],
    ])('schreibt [%s; %s], wie man es eingeben würde', (from, to, written) => {
        const [low, high] = [from, to].map((text) => fromTerm(parseConstant(text, 'x', null)));
        if (low?.exact == null || high?.exact == null) throw new Error('Keine Konstante');
        const { exact: start } = low;
        expect(
            describeRange({ min: low.value, max: high.value, from: start, to: high.exact }),
        ).toBe(written);
    });
});
