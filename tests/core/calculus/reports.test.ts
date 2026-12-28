import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps } from '../../../src/core/budget.ts';
import { toLatex, toText } from '../../../src/core/calculus/notation.ts';
import {
    reportAntiderivative,
    reportDerivative,
    reportIntegral,
    reportTangent,
    writeDecimal,
    type CalculusReport,
} from '../../../src/core/calculus/reports.ts';
import { writeValue } from '../../../src/core/calculus/reports/report.ts';
import { integer } from '../../../src/core/calculus/term.ts';
import { constant } from './arbitrary.ts';

const result = (report: CalculusReport): string => toText(report.result);
/** Kurzfassung im Verlauf */
const summary = (report: CalculusReport): string => toText(report.summary).trim();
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

    it.each([
        ['|x|·sin(x)', 1, 'f′(0) = 0'],
        ['|x|^1,5', 1, 'f′(0) = 0'],
        ['Si(x)', 1, 'f′(0) = 1'],
        ['Si(x)', 2, 'f″(0) = 0'],
        ['√x·sin(x)', 1, 'f′(0) = 0'],
        ['|sin(x)|^1,5', 1, 'f′(x) = 0 für sin(x) = 0'],
    ] as const)(
        'schränkt %s nicht ein, wo nur die Formel für f%s versagt',
        (source, order, value) => {
            const found = facts(reportDerivative(source, order, null));
            expect(Object.keys(found).filter((label) => label.includes('nur für'))).toEqual([]);
            expect(found['Stetig ergänzt']).toBe(
                `${value} als Grenzwert, denn dort ist die Formel nicht definiert`,
            );
        },
    );

    it.each([
        ['|x|', 2, 'x ≠ 0'],
        ['|x-1|+x²', 2, 'x ≠ 1'],
        ['x·|x|', 3, 'x ≠ 0'],
        ['asin(sin(x))', 2, 'cos(x) ≠ 0'],
        ['√(x²)', 2, 'x ≠ 0'],
        // Bei 1 ist die Stelle hebbar, bei −1 hat f einen Knick.
        ['|x²-1|·(x-1)', 1, 'x ≠ −1'],
    ] as const)(
        'nimmt bei %s der Ordnung %d die Stellen ohne f′ aus',
        (source, order, expected) => {
            const found = facts(reportDerivative(source, order, null));
            const [, restriction] =
                Object.entries(found).find(([label]) => label.endsWith('zusätzlich nur für')) ?? [];
            expect(restriction).toBe(expected);
        },
    );

    it.each([
        ['((x-1)(1-x²))^(3/2)', 'x ≠ 1'],
        ['((x-1)²(x-2)²(x-3))^(3/2)', 'x ≠ 1, x ≠ 2'],
        ['(cos(x)·(cos(x)-1))^(3/2)', 'cos(x) − 1 ≠ 0'],
        // Einzelne Stellen, an denen f ohnehin nicht definiert ist, kosten nichts.
        ['((x-1)²·(x-2)²·x)^(3/2)', undefined],
        ['x²', undefined],
        ['√x', 'x > 0'],
        ['√(x²-1)', '|x| > 1'],
        ['√(sin(x))', 'sin(x) > 0'],
    ])('nimmt bei %s vereinzelte Stellen des Definitionsbereichs aus', (source, expected) => {
        const found = facts(reportDerivative(source, 1, null));
        expect(found['f′ zusätzlich nur für']).toBe(expected);
    });

    it.each([
        '(cos(x)-1)^(3/2)',
        '√x+√(-x)',
        'arcsin(x²+1)',
        '√(sin(x)-1)',
        '√(x-1)+√(1-x)',
        // Schon die periodische Bedingung lässt kein Intervall übrig.
        '√(cos(x)-1)+√x',
        '√(cos(x)-1)·ln(x)',
        '√(cos(x)-1)·√(x-100000)',
        '√(cos(x)-1)+√(sin(√2·x))',
    ])(
        'nennt für %s keine Ableitung und keine Stammfunktion, weil f nur vereinzelt definiert ist',
        (source) => {
            const reason = 'f ist nur an einzelnen Stellen definiert, auf keinem Intervall';
            for (const order of [1, 2, 3] as const) {
                const derivative = reportDerivative(source, order, null);
                expect(result(derivative)).toMatch(/^f ist nirgends .*differenzierbar$/);
                expect(facts(derivative)['Grund']).toBe(reason);
                expect(derivative.steps).toEqual([]);
            }
            const antiderivative = reportAntiderivative(source, null);
            expect(result(antiderivative)).toBe('f hat keine Stammfunktion');
            expect(facts(antiderivative)['Grund']).toBe(reason);
        },
    );

    it('sagt nur über die Formel etwas, wo der Beweis für f′ fehlt', () => {
        const found = facts(reportDerivative('x·|sin(x)|', 1, null));
        expect(found['Formel für f′ gilt nur für']).toBe('sin(x) ≠ 0');
        expect(found['f′ zusätzlich nur für']).toBeUndefined();
    });

    it('nennt eine Stelle nur einmal, an der die Formel aus zwei Gründen versagt', () => {
        const { facts: found } = reportDerivative('Si(Si(ln(x-1)))', 2, null);
        const continued = found.filter(({ label }) => label === 'Stetig ergänzt');
        expect(continued.map(({ content }) => toText(content))).toEqual([
            'f″(2) = −1 als Grenzwert, denn dort ist die Formel nicht definiert',
        ]);
    });

    it('gelingt auch, wo die Stellen ohne f′ nur mühsam zu untersuchen sind', async () => {
        const inner = fc.constantFrom('2^x', '3^(-x)', 'arctan(x)', 'tanh(x)', 'ln(x)', 'erf(x)');
        const level = fc.constantFrom('1/2', '3/4', '√2/2', 'ln(2)', '1/π');
        const frame = fc.constantFrom<(u: string, c: string) => string>(
            (u, c) => `|${u}-${c}|`,
            (u, c) => `√(${u}-${c})`,
            (u, c) => `${u}·√(${c}-${u})`,
            (u, c) => `asin(${u}/(${c}))`,
        );
        await fc.assert(
            fc.property(frame, inner, level, fc.constantFrom(1, 2), (wrap, u, c, order) => {
                const report = reportDerivative(wrap(u, c), order, null);
                const restricted = Object.keys(facts(report)).filter((label) =>
                    label.includes('nur für'),
                );
                expect(restricted.length, wrap(u, c)).toBeGreaterThan(0);
            }),
            { numRuns: 40 },
        );
    });

    it('leitet nichts ab, was nirgends definiert ist', () => {
        for (const source of ['√(-1-x²)', 'ln(-|x|-1)', 'asin(x²+2)']) {
            expect(() => reportDerivative(source, 1, null)).toThrow('für kein reelles x definiert');
            expect(() => reportAntiderivative(source, null)).toThrow(
                'für kein reelles x definiert',
            );
        }
    });

    it('bricht ab, wenn die Ableitungen ausufern', () => {
        const nested = `${'cos('.repeat(14)}x${')'.repeat(14)}`;
        expect(() => reportDerivative(nested, 3, null)).toThrow('zu umfangreich');
        expect(result(reportDerivative(nested, 1, null))).toContain('f′(x) = ');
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
            Steigungswinkel: '≈ 80.5377°',
            Normale: 'y = 19/2 − x/6',
        });
        expect(report.value).toEqual({ value: 6, exact: integer(6) });
        expect(report.graph.subject).toEqual({ type: 'tangent', x: 3, y: 9, isVertical: false });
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

    it.each([
        ['√x·sin(x)', '0', 'y = 0', 'rechts'],
        ['cos(√x)', '0', 'y = 1 − x/2', 'rechts'],
        ['(1-x)·asin(x)', '1', 'y = (π·(1 − x))/2', 'links'],
        ['x^1,5', '0', 'y = 0', 'rechts'],
        ['√x', '0', 'Senkrechte Tangente x = 0', 'rechts'],
    ])('nennt die Tangente von %s am Rand bei %s einseitig', (source, position, expected, side) => {
        const report = reportTangent(source, position, null);
        expect(result(report)).toBe(expected);
        expect(facts(report)['Einseitige Tangente']).toContain(`nur ${side} davon definiert`);
    });

    it.each([
        ['√x', '0', 'f′(x) → ∞ für x → 0^(+)'],
        ['-√x', '0', 'f′(x) → −∞ für x → 0^(+)'],
        ['acos(x)', '1', 'f′(x) → −∞ für x → 1^(−)'],
        ['√(1-x²)', '1', 'f′(x) → −∞ für x → 1^(−)'],
    ])(
        'nennt die Richtung der senkrechten Tangente von %s bei %s',
        (source, position, expected) => {
            const report = reportTangent(source, position, null);
            expect(result(report)).toBe(`Senkrechte Tangente x = ${position}`);
            expect(facts(report)['Steigung']).toBe(expected);
            expect(report.graph.subject).toMatchObject({ isVertical: true });
        },
    );

    it('begründet, warum es keine Tangente gibt', () => {
        expect(facts(reportTangent('√|x|', '0', null))['Einseitige Ableitungen']).toBe(
            'links −∞, rechts ∞',
        );
        const isolated = reportTangent('√(cos(x)-1)', '0', null);
        expect(result(isolated)).toContain('nicht differenzierbar');
        expect(facts(isolated)['Grund']).toContain('nur an dieser Stelle');
        // Die Reihe um 0 beginnt erst mit x¹⁰; so weit wird kein Grenzwert entwickelt.
        const polynomial = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880]
            .map((factorial, power) => `x^${power}/${factorial}`)
            .slice(1)
            .join('-');
        const open = reportTangent(`√(e^x-1-${polynomial})`, '0', null);
        expect(result(open)).toBe('Steigung bei x = 0 nicht bestimmbar');
        expect(facts(open)['Grund']).toContain('Grenzwert von f′ wurde nicht gefunden');
    });

    it.each([
        ['x/x', '0'],
        ['x²/x', '0'],
        ['√x·√x', '-1'],
        ['e^(ln(x))', '-1'],
        ['sin(asin(x))', '2'],
        ['x·ln(x)/ln(x)', '1'],
    ])('gibt es zu %s bei %s nicht, obwohl der gekürzte Term dort einen Wert hat', (source, x) => {
        expect(() => reportTangent(source, x, null)).toThrow('nicht definiert');
    });

    it.each([
        ['x', '45°'],
        ['-x', '−45°'],
        ['5', '0°'],
        ['√3·x', '60°'],
        ['-x·√3/3', '−30°'],
        // Gerundet sieht auch dieser Winkel wie 15° aus.
        ['0,2679491924·x', '≈ 15°'],
        ['x/2', '≈ 26.5651°'],
    ])('kennzeichnet den Winkel von %s als exakt oder gerundet', (source, expected) => {
        expect(facts(reportTangent(source, '3', null))['Steigungswinkel']).toBe(expected);
    });

    it.each([
        ['√x', '4', 'f′(4) = 1/4 = 0.25'],
        ['x/3', '1', 'f′(1) = 1/3 ≈ 0.333333333333'],
        ['x/8192', '1', 'f′(1) = 1/8192 = 0.0001220703125'],
        ['x/2^14', '1', 'f′(1) = 1/16384 = 0.00006103515625'],
        ['x/2^20', '1', 'f′(1) = 1/1048576 ≈ 9.53674316406·10^(−7)'],
        ['√2·x', '1', 'f′(1) = √(2) ≈ 1.41421356237'],
    ])('schreibt = nur vor vollständigen Dezimalzahlen: %s bei %s', (source, x, expected) => {
        expect(facts(reportTangent(source, x, null))['Steigung']).toBe(expected);
    });

    // Erwartet nach der Reihe f′(x) = −x/12 + x³/180 − x⁵/6720 + …
    it.each([
        ['(1-cos(x))/x²', '0,001', '−0.0000833333277778'],
        ['(1-cos(x))/x²', '0,01', '−0.000833327777793'],
    ])('zeigt trotz Auslöschung nur richtige Ziffern: %s bei %s', (source, x, expected) => {
        const found = facts(reportTangent(source, x, null));
        expect(found['Steigung']?.split(' ≈ ')[1]).toBe(expected);
    });

    it('behauptet nicht, f sei an einer einzelnen Stelle undefiniert, wenn nur der Wert fehlt', () => {
        expect(() => reportTangent('√(x²·(x-1))', '0', null)).toThrow('lässt sich nicht bestimmen');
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

    // Die Rekursion über den Exponenten endet im Budget, bevor der Stapel überläuft.
    it.each(['arccos(√x)/√(x^1E20)', 'arcsin(x)/x^500000', 'arccos(√(x+1))/x^30000'])(
        'gibt bei ∫ %s dx auf, ohne abzustürzen',
        (source) => {
            const { result: written } = reportAntiderivative(source, null);
            expect(toText(written)).toContain('keine Stammfunktion gefunden');
        },
    );

    it.each([
        ['e^(x³)', 'nicht elementar darstellbar', 'Bewiesen', 'Liouville'],
        ['√(1+x³)', 'nicht elementar darstellbar', 'Bewiesen', 'Tschebyscheff'],
        ['1/(x^5-x-1)', 'elementar, aber hier ohne Formel', 'Bewiesen', 'Nullstellen des Nenners'],
        ['x^x', 'keine Stammfunktion gefunden', 'Nicht gefunden', 'beweist nicht'],
        ['|sin(x)|', 'keine Stammfunktion gefunden', 'Nicht gefunden', 'beweist nicht'],
    ])('nennt zu %s, was feststeht: %s', (source, outcome, label, reason) => {
        const report = reportAntiderivative(source, null);
        expect(result(report)).toMatch(/^∫ .* dx: /);
        expect(result(report).endsWith(` dx: ${outcome}`)).toBe(true);
        expect(summary(report)).toBe(outcome);
        expect(facts(report)[label]).toContain(reason);
        expect(report.steps).toEqual([]);
    });

    it('behauptet über die Nullstellen des Nenners nur Bewiesenes', () => {
        const proven = facts(reportAntiderivative('1/(x^5-x-1)', null))['Bewiesen'];
        expect(proven).toContain('Rothstein und Trager');
        expect(proven).toContain('unzerlegbaren Polynoms vom Grad 3 oder höher');
        // Hier sind die Residuen bis auf den Faktor ∛2/6 dritte Einheitswurzeln vom Grad 2.
        const cubic = facts(reportAntiderivative('(x+1)/(x³-6x-6)', null))['Bewiesen'];
        expect(cubic).toBe(proven);
        expect(cubic).not.toContain('gemeinsamen Faktor');
        const open = facts(reportAntiderivative('1/(x³+10^8·x+1)', null));
        expect(open['Bewiesen']).toBeUndefined();
        expect(open['Nicht gefunden']).toContain('beweist nicht');
    });

    it.each([
        ['x·|x|', '|x|^3/3'],
        ['x²·|x|', '(x·|x|^3)/4'],
        ['1/((x-√2)(x-√3))', '(ln|x − √(2)| − ln|x − √(3)|)/(√(2) − √(3))'],
        ['|x|·sin(x)', 'sin|x| − |x|·cos(x)'],
        // Mit |x| als neuer Veränderlicher stünde überall x/|x| davor.
        ['cos(x)·ln|x|', 'ln|x|·sin(x) − Si(x)'],
        ['cos(2x)·ln|x|', '(ln|x|·sin(2·x))/2 − Si(2·x)/2'],
        [
            'x²·cos(x)·ln|x|',
            '(x^2·sin(x) + 2·x·cos(x) − 2·sin(x))·ln|x| + x·cos(x) + 2·Si(x) − 3·sin(x)',
        ],
        ['ln(asin(x))', 'x·ln(arcsin(x)) − Si(arcsin(x))'],
    ])('findet zu %s die Stammfunktion %s', (source, expected) => {
        const report = reportAntiderivative(source, null);
        expect(summary(report)).toBe(`= ${expected} + C`);
        expect(facts(report)['Probe']).toContain('bewiesen');
    });

    it.each([
        ['e^(-|x|)', 'F(0) = 0'],
        ['sin|x|', 'F(0) = 0'],
        ['1/(1+|x-1|)', 'F(1) = 0'],
        ['e^(-|2x-1|)', 'F(1/2) = 0'],
    ])('nennt zu ∫ %s dx den Grenzwert am Knick', (source, expected) => {
        expect(facts(reportAntiderivative(source, null))['Stetig ergänzt']).toContain(expected);
    });

    it.each(['|x|', '1/x', '1/√|x|', 'x²', 'ln(x)', '1/(2+cos(x))'])(
        'ergänzt bei ∫ %s dx nichts',
        (source) => {
            expect(facts(reportAntiderivative(source, null))['Stetig ergänzt']).toBeUndefined();
        },
    );

    it.each([
        ['1/x', true],
        ['√(x²-1)', true],
        ['ln(x²-1)', true],
        ['1/cos(x)²', true],
        ['√x/(1+x)', false],
        ['1/(9cos(x)²+8sin(x)cos(x)+2sin(x)²)', false],
        ['x²', false],
    ])('erlaubt zu %s verschiedene Konstanten: %s', (source, expected) => {
        const found = facts(reportAntiderivative(source, null));
        expect(found['Konstante'] !== undefined).toBe(expected);
    });

    it.each(['e^(-|x|)', '1/(1+sin(x)^4)', 'x²·e^(-|x|)', '1/(3+2cos(x)+2sin(x))'])(
        'warnt vor Sprüngen der Stammfunktion von c·(%s) unabhängig von c',
        (source) => {
            const jumps = (factor: string): boolean =>
                facts(reportAntiderivative(`${factor}·(${source})`, null))['Achtung'] !== undefined;
            const expected = source.startsWith('1/(3');
            for (const factor of ['1', '10^6', '-10^(-6)']) {
                expect(jumps(factor), factor).toBe(expected);
            }
        },
    );

    it('meldet auch für bestimmte Integrale großer Werte keinen Sprung, wo F stetig ist', () => {
        const warning = (source: string, from: string, to: string): string | undefined =>
            facts(reportIntegral(source, from, to, null))['Achtung'];
        expect(warning('10^4·e^(-|x|)', '-1', '1')).toBeUndefined();
        expect(warning('50000/(1+sin(x)^4)', '0', '3')).toBeUndefined();
        expect(warning('10^6/(3+2cos(x)+2sin(x))', '0', '2π')).toMatch(/^F springt bei x = π\. /);
    });
});

describe('Bestimmte Integrale', () => {
    it('gibt exakten Wert, Dezimalzahl und Einschließung an', () => {
        const report = reportIntegral('x²', '0', '1', null);
        expect(result(report)).toBe('∫[0; 1] x^2 dx = 1/3 ≈ 0.333333333333');
        // Auf 16 Ziffern gerundet stünde für √3 zweimal dieselbe Zahl da, und keine wäre eine Schranke.
        expect(facts(reportIntegral('√(3/4)', '3', '5', null))['Bewiesene Einschließung']).toBe(
            '1.732050807568877 ≤ I ≤ 1.732050807568878',
        );
        expect(facts(report)['Bewiesene Einschließung']).toMatch(
            /^0\.33333333333333\d* ≤ I ≤ 0\.3333/,
        );
        expect(report.steps.at(-1)?.rule).toBe('Hauptsatz: Grenzen einsetzen');
        expect(report.value?.value).toBeCloseTo(1 / 3, 14);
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

    it('teilt den Hauptsatz an den Sprungstellen der Stammfunktion', () => {
        const last = (from: string, to: string): string => {
            const { steps } = reportIntegral('1/(3+2cos(x)+2sin(x))', from, to, null);
            return toText(steps.at(-1)?.formula ?? { type: 'text', text: '' });
        };
        const F = '[2·arctan(tan(x/2) + 2)]';
        expect(last('0', '2π')).toContain(`= ${F}_0^(π^(−)) + ${F}_(π^(+))^(2·π) = 2·π`);
        expect(last('2π', '0')).toContain(`= ${F}_(2·π)^(π^(+)) + ${F}_(π^(−))^0 = −2·π`);
        expect(last('0', '1')).toContain(`= ${F}_0^1 = `);
    });

    it('warnt auch im Ergebnis vor Sprüngen der Stammfunktion', () => {
        const source = '1/(2sin(x)²+8sin(x)cos(x)+9cos(x)²)';
        const warning = (to: string): string | undefined =>
            facts(reportIntegral(source, '0', to, null))['Achtung'];
        expect(warning('π')).toMatch(/^F springt bei x = π\/2\. /);
        expect(warning('2π')).toContain('x = π/2 und an einer weiteren Stelle.');
        expect(warning('3π')).toContain('x = π/2 und an 2 weiteren Stellen');
        expect(warning('1')).toBeUndefined();
    });

    it.each([
        // Gerundet läge die Stelle im Definitionsbereich oder außerhalb der Grenzen.
        ['√(2-x)', '0', '2.0001', (x: number) => x > 2],
        ['√(1-x)', '0', '1.000001', (x: number) => x > 1],
        ['√(1-x)', '0', '1.00001', (x: number) => x > 1],
        ['arcsin(x)', '0', '1.0001', (x: number) => x > 1],
        ['√(x-π)', '3.1415', '4', (x: number) => x < Math.PI],
        ['√(x-1.23456)', '1.2345', '3', (x: number) => x < 1.23456],
        ['ln(x)', '-1', '1', (x: number) => x <= 0],
        // Als Gleitkommazahl liegt 1.1 schon knapp über 11/10.
        ['√(1.1-x)', '0', '1.1001', (x: number) => x > 1.1],
        ['√(0.1-x)', '0', '0.10001', (x: number) => x > 0.1],
        ['√(12345.678-x)', '0', '12345.679', (x: number) => x > 12345.678],
    ] as const)(
        'nennt für ∫ %s von %s bis %s eine Stelle, an der f wirklich fehlt',
        (source, from, to, isMissing) => {
            let message = '';
            try {
                reportIntegral(source, from, to, null);
            } catch (error) {
                message = (error as Error).message;
            }
            const example = Number(/nicht bei x = (.+)$/.exec(message)?.[1]?.replace('−', '-'));
            expect(isMissing(example), message).toBe(true);
            expect(example).toBeGreaterThanOrEqual(Number(from));
            expect(example).toBeLessThanOrEqual(Number(to));
        },
    );

    it.each([
        ['√x·√x', '-1', '1'],
        ['√x·√x', '-1', '-1'],
        ['e^(ln(x))·e^(-x)', '-∞', '∞'],
        ['sin(asin(x))', '2', '0'],
        ['√(sin(x))·√(sin(x))', '0', '2π'],
        ['√(sin(x))·√(sin(x))', '0', '2000π'],
        // cos(x) ≠ 0 hat unendlich viele Ränder, f selbst fehlt nur zwischen −1 und 1/2.
        ['cos(x)²/cos(x)+e^(ln(|x|-1))', '-∞', '1/2'],
        ['sin(asin(x))·e^(-x)', '0', '∞'],
        ['√(2-x)·√(2-x)', '0', '∞'],
        ['√(2-x)·√(2-x)', '∞', '0'],
        ['e^(ln(1-x))·e^(-x)', '0', '∞'],
        // Der gekürzte Nenner ist auf einem ganzen Abschnitt null.
        ['(|x|-x)/(|x|-x)', '0', '1'],
        ['(|x|-x)/(|x|-x)', '1', '1'],
        ['x·(|x|+x)/(|x|+x)', '-2', '1'],
    ])('verlangt %s von %s bis %s überall, auch wenn gekürzt wurde', (source, from, to) => {
        expect(() => reportIntegral(source, from, to, null)).toThrow('nicht überall definiert');
    });

    it.each([
        ['√x·√x', '0', '4', '8'],
        ['√x·√x', '0', '0', '0'],
        ['x²/x', '-1', '3', '4'],
        ['x²/x', '0', '0', '0'],
        ['(|x|-x)/(|x|-x)', '-2', '-1', '1'],
        ['√(sin(x))·√(sin(x))', '0', 'π', '2'],
        ['√(2-x²)·√(2-x²)', '-√2', '0', '(4·√(2))/3 ≈ 1.88561808316'],
    ])('erlaubt %s von %s bis %s', (source, from, to, expected) => {
        expect(summary(reportIntegral(source, from, to, null))).toBe(`= ${expected}`);
    });

    it('sagt, wenn eine Grenze nur als Grenzwert eingesetzt werden kann', () => {
        const rule = (source: string, from: string, to: string): string | undefined =>
            reportIntegral(source, from, to, null).steps.at(-1)?.rule;
        expect(rule('e^(-|x|)', '0', '1')).toContain('als Grenzwert');
        expect(rule('e^(-|x|)', '1', '2')).toBe('Hauptsatz: Grenzen einsetzen');
        expect(rule('e^(-x)', '0', '∞')).toBe('Hauptsatz: Grenzen einsetzen');
    });

    it('setzt gleiche Grenzen nicht in die Stammfunktion ein', () => {
        const report = reportIntegral('sin(x)/x', '0', '0', null);
        expect(result(report)).toBe('∫[0; 0] sin(x)/x dx = 0');
        expect(report.steps.map(({ rule }) => rule)).toEqual(['Gleiche Grenzen']);
    });

    it('zeigt nur Ziffern, die feststehen', () => {
        const report = reportIntegral('|sin(x)|', '0', '1000', null);
        expect(result(report)).toBe('∫[0; 1000] |sin(x)| dx ≈ 636.437620924');
        expect(facts(report)['Geschätzter Fehler']).toBeUndefined();
        // Bewiesen sind nur sieben Ziffern, die Quadratur kennt mehr.
        const wide = reportIntegral('sin(e^x)/√(x+1)', '0', '9', null);
        expect(result(wide)).toMatch(/ ≈ 0\.56852064477\d?$/);
        expect(facts(wide)['Bewiesene Einschließung']).toMatch(/^0\.568520.* ≤ I ≤ 0\.568520/);
        expect(facts(wide)['Geschätzter Fehler']).toContain('10^(−');
        const estimated = reportIntegral('√x·sin(1/x)', '0', '1', null);
        expect(result(estimated)).toMatch(/ ≈ 0\.4376\d{1,4}$/);
        expect(facts(estimated)['Geschätzter Fehler']).toContain('10^(−');
    });

    it('weist auf Werte hin, die nur die Stammfunktion belegt', () => {
        const large = reportIntegral('x^200', '0', '100', null);
        expect(result(large)).toBe('∫[0; 100] x^200 dx = 10^402/201 ≈ 4.97512437811·10^399');
        expect(facts(large)['Kontrolle']).toContain('zu groß');
        const oscillating = reportIntegral('sin(x²)', '0', '∞', null);
        expect(result(oscillating)).toContain('= √(2·π)/4');
        expect(facts(oscillating)['Kontrolle']).toContain('nicht genau genug');
        expect(facts(reportIntegral('x²', '0', '1', null))['Kontrolle']).toBeUndefined();
    });

    it('zählt viele uneigentliche Stellen nur zusammen', () => {
        const { facts: list } = reportIntegral('ln|sin(x)|', '0', '100', null);
        const improper = list.filter(({ label }) => label === 'Uneigentlich, konvergiert');
        expect(improper).toHaveLength(7);
        // Ränder sind 0 von rechts und π bis 31π von beiden Seiten.
        expect(toText(improper.at(-1)?.content ?? { type: 'text', text: '' })).toContain('57');
    });

    it('beugt einen einzelnen weiteren Rand', () => {
        const { facts: list } = reportIntegral('ln|sin(x)|', '0', '10', null);
        const last = list.findLast(({ label }) => label === 'Uneigentlich, konvergiert');
        expect(last === undefined ? '' : toText(last.content)).toContain('an einem weiteren Rand ');
    });

    it('unterscheidet „konvergiert“ von „nicht entscheidbar“', () => {
        const report = reportIntegral('x^(-0,999999)·cos(x)', '0', '1', null);
        expect(result(report)).toBe('∫[0; 1] cos(x)/x^(999999/1000000) dx konvergiert');
        expect(facts(report)).toEqual({
            Wert: 'nicht genau genug berechenbar',
            'Uneigentlich, konvergiert': 'f(x) ~ 1/x^(999999/1000000) für x → 0^(+)',
        });
        expect(report.value).toBeNull();
        expect(report.steps).toEqual([]);
    });

    it('zeigt statt einer erfundenen Null nur die Einschließung', () => {
        const report = reportIntegral('√(x)·sin(x)', '0', '10^6', null);
        expect(result(report)).toMatch(/ dx existiert$/);
        expect(facts(report)['Wert']).toBe('nicht genau genug berechenbar');
        expect(facts(report)['Bewiesene Einschließung']).toMatch(/^−\d+.* ≤ I ≤ \d+/);
        expect(report.value).toBeNull();
    });

    // Bis auf einen Anteil unter e^(−800) sind die Integranden 2·e^(−x) und e^(−x).
    it.each([
        ['e^1000/cosh(x+1000)', '1', '1.26424111766'],
        ['e^800/(e^(x+800)+1)', '1', '0.632120558829'],
    ])('lässt bei %s eine Einschließung ohne Aussage weg', (source, to, expected) => {
        const report = reportIntegral(source, '0', to, null);
        expect(result(report)).toMatch(new RegExp(`≈ ${expected}$`));
        expect(facts(report)).not.toHaveProperty('Bewiesene Einschließung');
    });

    it('behält die Einschließung einer Null und eine nur mäßig weite', () => {
        const zero = reportIntegral('cos(π·x)', '0', '1', null);
        expect(facts(zero)['Bewiesene Einschließung']).toMatch(/^−.* ≤ I ≤ \d/);
        const wide = reportIntegral('e^1000/(e^(1000x)+e^1000)', '0', '3', null);
        expect(facts(wide)['Bewiesene Einschließung']).toMatch(/^0\.7\d+ ≤ I ≤ 3\.0/);
    });

    it('nennt einen Pol, der sich nur als Zahl angeben lässt', () => {
        const report = reportIntegral('1/(x³+x-1)', '0', '1', null);
        expect(result(report)).toBe('∫[0; 1] 1/(x^3 + x − 1) dx = divergent');
        expect(facts(report)).toEqual({ 'Divergent, denn': 'Pol bei x ≈ 0.682327803828' });
    });

    it('nennt neben der geschlossenen Form alle Ziffern, die die Einschließung hergibt', () => {
        const report = reportIntegral('sin(x²/2)', '391', '394', null);
        expect(result(report)).toBe(
            '∫[391; 394] sin(x^2/2) dx = √(π)·(S(394/√(π)) − S(391/√(π))) ≈ 0.002507638106',
        );
        expect(report.steps.at(-1)?.rule).toContain('Hauptsatz');
        expect(facts(report)).not.toHaveProperty('Kontrolle');
    });

    it.each([
        ['ln(x)', '-∞', '1'],
        ['ln(x)·x^1E21', '-∞', '1'],
        ['x^x^1E21', '-∞', '∞'],
        ['x^x^1E9000', '-1E308', '-∞'],
        ['cos(√(x+1E20))·x²', '1', '-∞'],
    ])('nennt zu ∫ %s von %s bis %s eine endliche Lücke', (source, from, to) => {
        expect(() => reportIntegral(source, from, to, null)).toThrow(
            /^f ist zwischen den Grenzen nicht überall definiert(, zum Beispiel nicht bei x = −[\d.·^()]+)?$/,
        );
    });

    it.each([
        ['ln(x)', '-1', '1', 'nicht überall definiert'],
        ['√x', '-2', '-2', 'nicht überall definiert'],
        ['1/x', '0', '0', 'nicht bei x = 0'],
        ['x', '∞', '∞', 'gleichen unendlichen Grenzen'],
        ['sin(x)', '0', '∞', 'nicht entscheiden'],
        ['x', 'x', '1', 'untere Grenze darf kein x'],
    ])('meldet ∫ %s von %s bis %s', (source, from, to, message) => {
        expect(() => reportIntegral(source, from, to, null)).toThrow(message);
    });

    it.each([
        ['sin(e^x)', '0', '∞', 'π/2 − Si(1) ≈ 0.624713256428'],
        ['cos(e^x)', '0', '∞', '−Ci(1) ≈ −0.337403922901'],
        ['cos(e^|x|)', '2', '-∞', '2·Ci(1) − Ci(e^2) ≈ 0.565106497049'],
    ])(
        'kennt ∫ %s von %s bis %s auch, wo die Schwingungen kein Ende nehmen',
        (source, from, to, expected) => {
            const start = spentSteps();
            const report = reportIntegral(source, from, to, null);
            expect(summary(report)).toBe(`= ${expected}`);
            expect(facts(report)['Kontrolle']).toContain('nicht genau genug');
            expect(spentSteps() - start).toBeLessThan(500_000);
        },
    );

    it('sagt ohne Stammfunktion wenigstens, dass das Integral konvergiert', () => {
        const report = reportIntegral('cos(e^x)/(1+x²)', '0', '∞', null);
        expect(summary(report)).toBe('konvergiert');
        expect(facts(report)['Wert']).toBe('nicht genau genug berechenbar');
    });

    it('gibt dem Graphen die Fläche von links nach rechts mit', () => {
        const subjectOf = (from: string, to: string): unknown =>
            reportIntegral('e^(-x²)', from, to, null).graph.subject;
        expect(subjectOf('2', '0')).toEqual({ type: 'area', from: 0, to: 2 });
        expect(subjectOf('-∞', '∞')).toEqual({ type: 'area', from: -Infinity, to: Infinity });
    });

    it('rechnet mit ANS weiter', () => {
        const ans = { value: 1.5, exact: constant('3/2') };
        expect(result(reportIntegral('ans·x', '0', '2', ans))).toContain('= 3');
    });
});

describe('Kurzfassung für den Verlauf', () => {
    it.each<[CalculusReport, string]>([
        [reportDerivative('x²', 1, null), '= 2·x'],
        [reportAntiderivative('x²', null), '= x^3/3 + C'],
        [reportIntegral('x', '0', '1', null), '= 1/2 = 0.5'],
        [reportIntegral('x^x', '0', '1', null), '≈ 0.783430510712'],
        [reportIntegral('1/x²', '-1', '1', null), '= +∞  (divergent)'],
        [reportIntegral('√(x)·sin(x)', '0', '10^6', null), 'existiert'],
        // Eine Tangente ist erst mit ihrer ganzen Gleichung verständlich.
        [reportTangent('x²', '0', null), 'y = 0'],
        [reportTangent('√x', '0', null), 'Senkrechte Tangente x = 0'],
        [reportTangent('|x|', '0', null), 'f ist bei x = 0 nicht differenzierbar'],
    ])('%#: %s', (report, expected) => {
        expect(summary(report)).toBe(expected);
    });

    it.each([
        ['cos(7^9000+1)', 'nicht genau bestimmbar', 'nicht genau bestimmbar'],
        ['e^(e^20)·(7^80+√2+√3+√5+√7+√11+√13)', 'zu groß', 'zu groß'],
        // Ein lesbarer Term sagt mehr.
        ['cos(1E9000)', '= cos(10^9000)', 'cos(10^9000)'],
        ['e^(e^20)', '= e^(e^20)', 'e^(e^20)'],
    ])('sagt auch zu %s, wie es um den Wert steht', (source, expected, value) => {
        const report = reportIntegral(source, '0', '1', null);
        expect(summary(report)).toBe(expected);
        const lines = [report.result, ...report.steps.slice(-1).map(({ formula }) => formula)];
        expect(lines.map((line) => toText(line).endsWith(` ${expected}`))).toEqual([true, true]);
        const exact = report.value?.exact ?? null;
        expect(exact && toText(writeValue(exact))).toBe(value);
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
