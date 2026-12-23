import { describe, expect, it } from 'vitest';
import { toLatex, toText } from '../../../src/core/calculus/notation.ts';
import {
    reportAntiderivative,
    reportDerivative,
    reportIntegral,
    reportTangent,
    writeDecimal,
    type CalculusReport,
} from '../../../src/core/calculus/reports.ts';

const result = (report: CalculusReport): string => toText(report.result);
const facts = (report: CalculusReport): Record<string, string> =>
    Object.fromEntries(report.facts.map(({ label, content }) => [label, toText(content)]));

describe('Ableitungen', () => {
    it.each([
        [1, 'f′(x) = 3·x^2'],
        [2, 'f″(x) = 6·x'],
        [3, 'f‴(x) = 6'],
    ] as const)('%s. Ableitung von x³', (order, expected) => {
        const report = reportDerivative('x³', order, null);
        expect(result(report)).toBe(expected);
        expect(report.graph.curves.map(({ label }) => label)).toHaveLength(2);
    });

    it('nennt Definitionsbereich und zusätzliche Einschränkungen', () => {
        expect(facts(reportDerivative('√x', 1, null))).toMatchObject({
            'Definiert für': 'x ≥ 0',
            'f′ zusätzlich nur für': 'x > 0',
        });
        expect(facts(reportDerivative('|x|', 1, null))['f′ zusätzlich nur für']).toBe('x ≠ 0');
    });

    it('ordnet die Schritte höherer Ableitungen zu', () => {
        const { steps } = reportDerivative('sin(x)', 2, null);
        expect(steps.map(({ rule }) => rule)).toEqual(['f′: Grundableitung', 'f″: Grundableitung']);
    });
});

describe('Tangenten', () => {
    it('gibt Tangente, Normale und Winkel an', () => {
        const report = reportTangent('x²', '3', null);
        expect(result(report)).toBe('y = 6·x − 9');
        expect(facts(report)).toEqual({
            Berührpunkt: 'P(3 | 9)',
            Steigung: 'f′(3) = 6',
            Steigungswinkel: '80.5377°',
            Normale: 'y = 19/2 − x/6',
        });
        expect(report.value).toBe(6);
        expect(report.graph.point).toEqual({ x: 3, y: 9 });
    });

    it.each([
        ['cos(x)', '0', 'y = 1', 'x = 0'],
        ['ln(x)', 'e', 'y = x/e', 'y = −e·x + e^2 + 1'],
        ['x·|x|', '0', 'y = 0', 'x = 0'],
    ])('behandelt %s bei %s', (source, position, tangent, normal) => {
        const report = reportTangent(source, position, null);
        expect(result(report)).toBe(tangent);
        expect(facts(report)['Normale']).toBe(normal);
    });

    it('erkennt Knicke, Spitzen und senkrechte Tangenten', () => {
        const kink = reportTangent('|x|', '0', null);
        expect(result(kink)).toBe('f ist bei x = 0 nicht differenzierbar');
        expect(facts(kink)['Einseitige Ableitungen']).toBe('links −1, rechts 1');
        expect(result(reportTangent('√x', '0', null))).toBe('Senkrechte Tangente x = 0');
        expect(result(reportTangent('√|x|', '0', null))).toContain('nicht differenzierbar');
    });

    it('verlangt eine Stelle im Definitionsbereich', () => {
        expect(() => reportTangent('1/x', '0', null)).toThrow('an der Stelle 0 nicht definiert');
        expect(() => reportTangent('ln(x)', '-1', null)).toThrow('nicht definiert');
        expect(() => reportTangent('x', 'x', null)).toThrow('darf kein x enthalten');
    });
});

describe('Stammfunktionen', () => {
    it('nennt Probe, Definitionsbereich und Konstante', () => {
        const report = reportAntiderivative('1/x', null);
        expect(result(report)).toBe('∫ 1/x dx = ln|x| + C');
        expect(facts(report)).toMatchObject({
            Probe: 'F′(x) = f(x), durch Ableiten symbolisch bewiesen',
            'Definiert für': 'x ≠ 0',
            Konstante: 'C darf auf jedem Teilintervall des Definitionsbereichs anders sein.',
        });
    });

    it.each([
        ['e^(-x²)', 'Fehlerfunktion', 'erf(x) = 2/√(π)∫[0; x] e^(−t^2) dt'],
        ['e^(x²)', 'Imaginäre Fehlerfunktion', 'erfi(x) = 2/√(π)∫[0; x] e^(t^2) dt'],
        ['sin(x)/x', 'Integralsinus', 'Si(x) = ∫[0; x] sin(t)/t dt'],
        ['cos(x)/x', 'Integralkosinus', 'Ci(x) = −∫[x; ∞] cos(t)/t dt'],
        ['e^x/x', 'Integralexponentialfunktion', 'Ei(x) = ∫[−∞; x] (e^t)/t dt'],
        ['sin(x²)', 'Fresnel-Integral S', 'S(x) = ∫[0; x] sin((π·t^2)/2) dt'],
        ['cos(x²)', 'Fresnel-Integral C', 'C(x) = ∫[0; x] cos((π·t^2)/2) dt'],
    ])('erklärt die Funktion in ∫ %s dx', (source, label, definition) => {
        const found = facts(reportAntiderivative(source, null));
        expect(found[label]?.replace(/[ ()·]/g, '')).toBe(definition.replace(/[ ()·]/g, ''));
        expect(found['Nicht elementar']).toContain('Liouville');
    });

    it.each([
        ['e^(x³)', 'Bewiesen', 'Liouville'],
        ['√(1+x³)', 'Bewiesen', 'Tschebyscheff'],
        ['1/(x^5-x-1)', 'Bewiesen', 'Nullstellen des Nenners'],
        ['x^x', 'Nicht gefunden', 'beweist nicht'],
    ])('begründet, warum es zu %s keine Formel gibt', (source, label, reason) => {
        const report = reportAntiderivative(source, null);
        expect(result(report)).toContain('nicht geschlossen darstellbar');
        expect(facts(report)[label]).toContain(reason);
        expect(report.steps).toEqual([]);
    });

    it('warnt vor Sprüngen der Stammfunktion', () => {
        const report = reportAntiderivative('1/(26-10sin(x)+10cos(x)·0)', null);
        expect(report.facts.length).toBeGreaterThan(0);
    });
});

describe('Bestimmte Integrale', () => {
    it('gibt exakten Wert, Dezimalzahl und Einschließung an', () => {
        const report = reportIntegral('x²', '0', '1', null);
        expect(result(report)).toBe('∫[0; 1] x^2 dx = 1/3 ≈ 0.333333333333');
        expect(facts(report)['Bewiesene Einschließung']).toMatch(
            /^0\.33333333333333\d* ≤ I ≤ 0\.3333/,
        );
        expect(report.steps.at(-1)?.rule).toBe('Hauptsatz: Grenzen einsetzen');
        expect(report.value).toBeCloseTo(1 / 3, 14);
    });

    it('lässt bei ganzen Zahlen die Dezimalzahl weg', () => {
        expect(result(reportIntegral('sin(x)', '0', 'π', null))).toBe('∫[0; π] sin(x) dx = 2');
    });

    it('begründet Konvergenz und Divergenz', () => {
        const converging = facts(reportIntegral('1/x²', '1', '∞', null));
        expect(converging['Uneigentlich, konvergiert']).toBe('f(x) ~ 1/x^2 für x → ∞');
        const diverging = reportIntegral('1/x', '-1', '2', null);
        expect(result(diverging)).toBe('∫[−1; 2] 1/x dx = divergent');
        expect(facts(diverging)['Cauchy-Hauptwert']).toBe('ln(2) ≈ 0.69314718056');
        expect(diverging.value).toBeNull();
        expect(result(reportIntegral('1/x²', '-1', '1', null))).toContain('+∞');
        expect(result(reportIntegral('-1/x²', '-1', '1', null))).toContain('−∞');
    });

    it('kennzeichnet Näherungen', () => {
        const report = reportIntegral('x^x', '0', '1', null);
        expect(result(report)).toBe('∫[0; 1] x^x dx ≈ 0.783430510712');
        expect(facts(report)['Exakter Wert']).toBe('keine geschlossene Form gefunden');
        expect(facts(report)['Geschätzter Fehler']).toContain('±');
        expect(report.steps).toEqual([]);
    });

    it.each([
        ['ln(x)', '-1', '1', 'nicht überall definiert'],
        ['sin(x)', '0', '∞', 'nicht entscheiden'],
        ['x', 'x', '1', 'untere Grenze darf kein x'],
    ])('meldet ∫ %s von %s bis %s', (source, from, to, message) => {
        expect(() => reportIntegral(source, from, to, null)).toThrow(message);
    });

    it('wählt einen passenden Ausschnitt für den Graphen', () => {
        const bounded = reportIntegral('x', '2', '0', null).graph;
        expect(bounded.shaded).toEqual({ from: 0, to: 2 });
        for (const [from, to] of [
            ['-∞', '∞'],
            ['0', '∞'],
            ['-∞', '0'],
        ] as const) {
            const { shaded, ...view } = reportIntegral('e^(-x²)', from, to, null).graph;
            expect(Number.isFinite(view.from) && Number.isFinite(view.to)).toBe(true);
            expect(shaded?.from).toBeGreaterThanOrEqual(view.from);
            expect(shaded?.to).toBeLessThanOrEqual(view.to);
        }
    });

    it('rechnet mit ANS weiter', () => {
        expect(result(reportIntegral('ans·x', '0', '2', 1.5))).toContain('= 3');
    });
});

describe('Ausgabeformate', () => {
    it('schreibt LaTeX', () => {
        expect(toLatex(reportIntegral('e^(-x²)', '-∞', '∞', null).result)).toBe(
            '\\int_{-\\infty}^{\\infty} \\mathrm{e}^{-x^{2}} dx = \\sqrt{\\pi} \\approx 1.77245385091',
        );
        expect(toLatex(reportAntiderivative('1/(2+cos(x))', null).result)).toContain(
            '\\frac{x - 2\\,\\arctan',
        );
        expect(toLatex(reportDerivative('x^(4/3)·|x-1|', 1, null).result)).toContain(
            '\\sqrt[3]{x}',
        );
        expect(toLatex(reportDerivative('x³', 2, null).result)).toBe("f''\\left(x\\right) = 6x");
        expect(toLatex(reportTangent('|x|', '0', null).result)).toContain('\\text{ ist bei }');
        const [step] = reportAntiderivative('e^x/x', null).facts.slice(1);
        expect(step === undefined ? '' : toLatex(step.content)).toContain('\\operatorname{Ei}');
    });

    it.each([
        [0, '0'],
        [-2.5, '−2.5'],
        [1.5e-7, '1.5·10^(−7)'],
        [2e30, '2·10^30'],
    ])('schreibt %s als %s', (value, expected) => {
        expect(toText(writeDecimal(value))).toBe(expected);
    });
});
