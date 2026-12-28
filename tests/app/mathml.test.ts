import { describe, expect, it } from 'vitest';
import { parseFunction } from '../../src/core/calculus/parse.ts';
import {
    operator,
    parentheses,
    row,
    subscript,
    symbol,
    text,
    writeTerm,
    type Notation,
} from '../../src/core/calculus/notation.ts';
import { renderFormula } from '../../src/ui/mathml.ts';

const render = (source: string): string =>
    renderFormula(writeTerm(parseFunction(source).term)).innerHTML;

describe('renderFormula', () => {
    it.each([
        ['x²', '<msup><mi>x</mi><mn>2</mn></msup>'],
        ['x/2', '<mfrac><mi>x</mi><mn>2</mn></mfrac>'],
        ['√x', '<msqrt><mi>x</mi></msqrt>'],
        ['x^(1/3)', '<mroot><mi>x</mi><mn>3</mn></mroot>'],
        ['e', '<mi mathvariant="normal">e</mi>'],
        ['π', '<mi>π</mi>'],
    ])('setzt %s', (source, expected) => {
        expect(render(source)).toContain(expected);
    });

    it('trennt Funktionsname und Argument für Vorleseprogramme', () => {
        expect(render('sin(x)')).toContain('<mi>sin</mi><mo>\u2061</mo>');
        expect(render('sin²(x)')).toContain('</msup><mo>\u2061</mo>');
    });

    it('dehnt Klammern nur um hohe Inhalte', () => {
        expect(render('sin(x²)')).toContain('stretchy="false"');
        expect(render('sin(1/x)')).toContain('stretchy="true"');
        expect(render('sin(√(1/x))')).toContain('stretchy="true"');
        expect(render('sin((1/x+1)³)')).toContain('stretchy="true"');
    });

    it('bricht nur an Rechenzeichen der obersten Ebene um', () => {
        const count = (source: string): number => render(source).split('<math').length - 1;
        expect(count('x²+x+1')).toBe(3);
        expect(count('sin(x²+x+1)')).toBe(1);
    });

    it('lässt ein Komma am Ende seiner Zeile stehen', () => {
        const solutions = row(
            symbol('a'),
            operator(' = '),
            symbol('b'),
            operator(', '),
            symbol('c'),
        );
        const sections = [...renderFormula(solutions).querySelectorAll('math')];
        expect(sections.map(({ textContent }) => textContent)).toEqual(['a', '=b,', 'c']);
    });

    it('lässt Text gewöhnlichen Text sein', () => {
        const formula = renderFormula(row(text('für '), symbol('x'), text(' > 0')));
        expect(formula.textContent).toBe('für x > 0');
        expect(formula.querySelectorAll('mtext')).toHaveLength(0);
    });

    it('hält ein ≈ mit dem Text dahinter in einer Zeile', () => {
        const formula = renderFormula(row(operator('≈ '), text('3.14159265358979')));
        expect(formula.innerHTML).toBe('≈&nbsp;3.14159265358979');
        const chained = renderFormula(row(symbol('x'), operator(' = '), text('jede Zahl')));
        expect(chained.querySelectorAll('math')).toHaveLength(2);
    });

    it('setzt Integrale, Indizes und Text in Klammern', () => {
        const bound: Notation = { type: 'number', text: '0' };
        const html = [
            { type: 'integral', from: bound, to: symbol('∞') } as const,
            { type: 'integral' } as const,
            subscript(symbol('x'), bound),
            parentheses(row(text('a'), operator(' ~ '), operator('± '), operator(' → '))),
        ].map((notation) => renderFormula(notation).innerHTML);
        expect(html[0]).toContain(
            '<msubsup><mo largeop="true" stretchy="true" class="is-bounded">',
        );
        expect(html[1]).not.toContain('msub');
        expect(html[2]).toContain('<msub>');
        expect(html[3]).toContain('<mtext>a</mtext><mo>∼</mo>');
    });
});
