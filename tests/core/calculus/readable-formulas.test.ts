import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps, withBudget } from '../../../src/core/budget.ts';
import { toText, writeTerm } from '../../../src/core/calculus/notation.ts';
import { parseFunction } from '../../../src/core/calculus/parse.ts';
import { valueAt } from '../../../src/core/calculus/precise.ts';
import {
    reportAntiderivative,
    reportDerivative,
    reportIntegral,
    reportTangent,
} from '../../../src/core/calculus/reports.ts';
import { term, written } from './arbitrary.ts';

/**
 * Eine Formel soll nach dem Rechnen nicht schlechter zu lesen sein als in der Eingabe. Die
 * Erwartungen stehen deshalb so da, wie man sie eingibt, nur mit gekürzten Brüchen statt
 * Dezimalzahlen.
 */

const derivative = (source: string): string => toText(reportDerivative(source, 1, null).result);

describe('Gewöhnliche Formeln stehen wie eingegeben da', () => {
    it.each([
        // Zins und Raten
        ['1000·1.08^20·x', '1000·(27/25)^20·x'],
        ['1000·(1+x/100)^20', '1000·(x/100 + 1)^20'],
        ['100·1.04^18·(1+x/100)^12', '100·(26/25)^18·(x/100 + 1)^12'],
        ['100·1.04^25·(1+x/1200)^60', '100·(26/25)^25·(x/1200 + 1)^60'],
        ['5000·1.05^18·(1+x/12)^120', '5000·(21/20)^18·(x/12 + 1)^120'],
        ['10^12·1.05^25·x', '1000000000000·(21/20)^25·x'],
        ['1000·((1+x/12)^240-1)/x', '(1000·((x/12 + 1)^240 − 1))/x'],
        // Das Komma der Rate bleibt an seiner Stelle, auch neben einem großen Betrag.
        ['10^6·1.01^10·x', '1000000·(101/100)^10·x'],
        ['2·10^9·0.98^15·x', '2000000000·(49/50)^15·x'],
        ['10^20·1.02^40·x', '(51/50)^40·10^20·x'],
        // Zahlenfaktor und Klammer bleiben getrennt, auch wenn sich Faktoren verschieben ließen.
        ['10^41·(6·x+32)^100', '10^41·(6·x + 32)^100'],
        ['5^90·(3+x/7)^200', '5^90·(x/7 + 3)^200'],
        ['1.04^15·(x+80)^30', '(26/25)^15·(x + 80)^30'],
        ['(2·x+23)^15/10^52', '(2·x + 23)^15/10^52'],
        ['7.5·10^15·x', '75·10^14·x'],
        ['1.6^10·x', '(8/5)^10·x'],
        // Dezimalzahlen in der Klammer bleiben Dezimalbrüche, auch bei kleinen Exponenten.
        ['(7.11·x+1.81)^5', '((711·x)/100 + 181/100)^5'],
        ['(4.13·x+3.23)^6', '((413·x)/100 + 323/100)^6'],
        ['(1.6·x+5.04)^7', '((8·x)/5 + 126/25)^7'],
        // 87 und 39 haben den Teiler 3 gemeinsam, 396 und 913 den Teiler 11.
        ['(8.7·x+3.9)^6', '((87·x)/10 + 39/10)^6'],
        ['(3.96·x+9.13)^72', '((99·x)/25 + 913/100)^72'],
        ['4000/(1+x/365)^2+8/(1+x/365)^3', '4000/(x/365 + 1)^2 + 8/(x/365 + 1)^3'],
        ['(x-17.25)^14·1.7^25', '(17/10)^25·(x − 69/4)^14'],
        // Klammer und Rate behalten ihre Zahlen, obwohl beide aus 2 und 5 bestehen.
        ['(1-0.4·x)^20/1.008^365', '(125/126)^365·((2·x)/5 − 1)^20'],
        ['(1-0.8·x)^30/0.7^96', '(10/7)^96·((4·x)/5 − 1)^30'],
        // Zwei Raten bleiben getrennt, auch wenn ihre Brüche Primfaktoren gemeinsam haben.
        ['0.99^360·1.055^48·x', '(99/100)^360·(211/200)^48·x'],
        // Neben einem langen Nenner steht wenigstens der Zähler als Potenz da.
        [
            '7·1.4^72·0.4/(1.4^72-1)·x',
            '(7^73·x)/17579191196679487607952439141774504725234703281775523412331440',
        ],
        // Eine Fakultät ist keine Rate: 3394891500·12^7 verriete nichts.
        ['x·19!', '121645100408832000·x'],
        // Zerfall und Verlust
        ['1000·0.8^20·x', '1000·(4/5)^20·x'],
        ['1000·0.9^30·x', '1000·(9/10)^30·x'],
        ['2500·0.98^180·x', '2500·(49/50)^180·x'],
        ['3000·0.96^30·x', '3000·(24/25)^30·x'],
        // Raten: Der Nenner 1,03¹⁰ − 1 ist im Kern nur noch eine lange Zahl.
        ['1.02^30/(1.03^10-1)·x', '((51/50)^30·10^20·x)/34391637934412192049'],
        [
            '6420615706073936·0.993^21/7910435605277613·x',
            '(6420615706073936·(993/1000)^21·x)/7910435605277613',
        ],
        // Wahrscheinlichkeiten
        ['x/13983816^3', 'x/13983816^3'],
        ['7.3^12·e^(-7.3)·x', '((73/10)^12·x)/e^(73/10)'],
        // Naturkonstanten
        ['6022·10^20·x', '6022·10^20·x'],
        ['414·x/10^23', '(414·x)/10^23'],
        ['10^30·(1+x/256)^365', '10^30·(x/256 + 1)^365'],
        // Nenner
        ['1/((1+x/365)^365+1.05^90)', '1/((x/365 + 1)^365 + (21/20)^90)'],
        ['1000/((1+x/12)^240+1.03^40)', '1000/((x/12 + 1)^240 + (103/100)^40)'],
        ['1/((1+x/365)^365·1.01^900+x²+1)', '1/((101/100)^900·(x/365 + 1)^365 + x^2 + 1)'],
        ['1/(1+(x/100)^40)', '1/(x^40/10^80 + 1)'],
        ['1/(1+(x/12)^150)', '1/(x^150/12^150 + 1)'],
        ['x^1462/(x^1462+12^1462)', 'x^1462/(x^1462 + 12^1462)'],
        ['1/(4+(x/100)^360)', '1/(x^360/10^720 + 4)'],
        ['1/(2.4+(x/360)^10)', '1/(x^10/360^10 + 12/5)'],
        ['1/(3.04+(x/360)^36)', '1/(x^36/360^36 + 76/25)'],
        ['4900/((1+x/1000)^15+0.5^180)', '4900/((x/1000 + 1)^15 + 1/2^180)'],
        // Wurzeln und Potenzen
        ['√((1+x/365)^365+1.05^90)', '√((x/365 + 1)^365 + (21/20)^90)'],
        ['((1+x/365)^365+1.05^90)^2', '((x/365 + 1)^365 + (21/20)^90)^2'],
        ['|1+x/365|^365', '|x/365 + 1|^365'],
        ['((2+x)^360-900000·1.6^365)^5', '((x + 2)^360 − 900000·(8/5)^365)^5'],
        ['((1+0.08·x)^2-2000·1.004^60)^4', '((2·x + 25)^2/625 − 2000·(251/250)^60)^4'],
        // Eine kleine Zahl neben x oder x² bleibt in der Klammer.
        ['(x²+x/27+(1/14)^513)^339', '(x^2 + x/27 + 1/14^513)^339'],
        ['1/(x+0.25)^9', '1/(x + 1/4)^9'],
        // Lange Zahlen, hinter denen keine Potenz steckt
        ['(20/21)^300·(x+30)^365', '(20/21)^300·(x + 30)^365'],
        ['10^300·(x+5)^30', '10^300·(x + 5)^30'],
        ['x·(1+0.0000019)^365', '(10000019/10000000)^365·x'],
    ])('%s als %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    // Sollwerte nach der Kettenregel
    it.each([
        ['1000·(1+x/100)^20', 'f′(x) = 200·(x/100 + 1)^19'],
        ['1/((1+x/365)^365+1.05^90)', 'f′(x) = −(x/365 + 1)^364/((x/365 + 1)^365 + (21/20)^90)^2'],
        ['1/(1+(x/100)^40)', 'f′(x) = −(4·x^39)/(10^79·(x^40/10^80 + 1)^2)'],
        ['1/(x+0.12)^5', 'f′(x) = −5/(x + 3/25)^6'],
        ['1/(x+0.3333)^2', 'f′(x) = −2/(x + 3333/10000)^3'],
    ])('auch in der Ableitung von %s: %s', (source, expected) => {
        expect(derivative(source)).toBe(expected);
    });

    it.each([
        ['1000·1.05^10·(1+x/100)^20', '(21/20)^10/10^37·((x + 100)^20)′'],
        ['(1+x/12)^20', '1/12^20·((x + 12)^20)′'],
    ])('auch der Faktor im Rechenweg zu %s: %s', (source, expected) => {
        const [first] = reportDerivative(source, 1, null).steps;
        expect(first?.rule).toBe('Faktorregel');
        expect(first === undefined ? '' : toText(first.formula)).toContain(` = ${expected}`);
        const [own] = reportAntiderivative(source, null).steps;
        const factor = expected.slice(0, expected.indexOf('·('));
        expect(own === undefined ? '' : toText(own.formula)).toContain(` = ${factor}·∫ `);
    });

    it('lässt neben einer Zehnerpotenz keine Nullen stehen', () => {
        expect(written('10^402·x/201')).toBe('(10^402·x)/201');
        expect(written('60·10^20·x')).toBe('6·10^21·x');
    });
});

describe('Zinsformeln aller Größen', () => {
    const capital = fc.constantFrom('1', '100', '250', '1000', '2500', '10000', '1000000');
    const rate = fc.constantFrom('1.01', '1.025', '1.04', '1.05', '1.075', '0.98', '0.95', '0.9');
    const years = fc.integer({ min: 10, max: 120 });
    const divisor = fc.constantFrom(12, 52, 100, 365, 1200);
    const height = fc.integer({ min: 20, max: 700 });

    it.each([
        ['1000000·0.9^10·(1+x/12)^20', '(x/4 + 3)^20/10000'],
        ['1000·1.04^20·(1+x/52)^20', '1000·(x/50 + 26/25)^20'],
    ])('nehmen einen Faktor in die Klammer, wenn er genau hineinpasst: %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it('behalten die eingegebene Klammer oder werden kürzer, nie wesentlich länger', async () => {
        const shapes = [
            (k: string, q: string, p: string) => `${k}·${q}·${p}`,
            (k: string, q: string, p: string) => `${k}/(${p}+${q})`,
            (k: string, q: string, p: string) => `√(${k}·${p}+${q})`,
            (k: string, q: string, p: string) => `(${k}·${p}+${q}·x)^2`,
        ];
        await fc.assert(
            fc.property(
                fc.constantFrom(...shapes),
                fc.tuple(capital, rate, years, divisor, height),
                (shape, [k, q, n, d, m]) => {
                    const source = shape(k, `${q}^${String(n)}`, `(1+x/${String(d)})^${String(m)}`);
                    const text = written(source);
                    if (text.length >= source.length) {
                        expect(text).toContain(`(x/${String(d)} + 1)^${String(m)}`);
                    }
                    // Aus 1.075 wird 43/40; dazu kommen Klammern und Leerzeichen.
                    expect(text.length).toBeLessThan(1.5 * source.length + 15);
                    const [expected, actual] = [term(source), term(text)].map((f) => valueAt(f, 1));
                    expect(Math.abs((actual ?? NaN) / (expected ?? NaN) - 1)).toBeLessThan(1e-12);
                },
            ),
            { numRuns: 200 },
        );
    });
});

describe('Gerundetes ANS in hohen Potenzen', () => {
    const ans = { value: 0.05123456789012345, exact: null };
    const shown = (source: string): string => {
        const { facts } = reportDerivative(source, 1, ans);
        const own = facts.find(({ label }) => label === 'Funktion');
        return own === undefined ? '' : toText(own.content);
    };

    it.each([
        ['Ans·(1+x/365)^365', 'f(x) ≈ 0.0512345678901·(x/365 + 1)^365'],
        ['Ans·(1+x/100)^20', 'f(x) ≈ 0.0512345678901·(x/100 + 1)^20'],
        ['(1+x/100)^50+Ans', 'f(x) ≈ (x/100 + 1)^50 + 0.0512345678901'],
        ['(1+Ans·x)^64', 'f(x) ≈ (0.0512345678901·x + 1)^64'],
        ['(1+Ans·x)^65', 'f(x) ≈ (0.0512345678901·x + 1)^65'],
        ['(1+Ans·x)^365', 'f(x) ≈ (0.0512345678901·x + 1)^365'],
        ['√(1+Ans·x)^365', 'f(x) ≈ (0.0512345678901·x + 1)^(365/2)'],
        ['(x²+Ans)^400', 'f(x) ≈ (x^2 + 0.0512345678901)^400'],
        ['1/((1+x/365)^365+Ans)', 'f(x) ≈ 1/((x/365 + 1)^365 + 0.0512345678901)'],
        ['1/((1+Ans·x)^30+1.05^20)', 'f(x) ≈ 1/((0.0512345678901·x + 1)^30 + 2.65329770514)'],
        // Der Hauptnenner unter der Wurzel kürzt sich nur bis auf Rundung heraus.
        ['√(x+Ans)·x', 'f(x) ≈ x·√(x + 0.0512345678901)'],
        ['-x·√(x+Ans)', 'f(x) ≈ −x·√(x + 0.0512345678901)'],
        ['√(x+Ans)·√(x-Ans)', 'f(x) ≈ √((x − 0.0512345678901)·(x + 0.0512345678901))'],
    ])('steht %s wie eingegeben da: %s', (source, expected) => {
        expect(shown(source)).toBe(expected);
    });

    // Der gerundete Wert bleibt selbst stehen; umgestellt stünde dort sein Kehrwert.
    it.each([
        [
            '(x-Ans)^12·1.003^24',
            2.718281828459045e-7,
            '1.07453951913·(x − 2.71828182846·10^(−7))^12',
        ],
        ['(x-Ans)^14·0.7^25', 17.25, '0.000134106861966·(x − 69/4)^14'],
        ['(x-Ans)^2·1.7^30', 2.718281828459045e-7, '8193465.72581·(x − 2.71828182846·10^(−7))^2'],
        ['(x-Ans)^15·1.7^30', 0.004166666666666667, '8193465.72581·(x − 0.00416666666667)^15'],
        ['(1+x/365)^8/(x²+Ans)', 1.0476190476190477, '(x/365 + 1)^8/(x^2 + 1.04761904762)'],
        ['Ans·(1+x/12)^2', 5320.6512345678, '5320.65123457·(x/12 + 1)^2'],
        ['Ans·(1+x/12)^5', 123456789.12345678, '123456789.123·(x/12 + 1)^5'],
        // 1000 und 10000 können hier eingegeben sein und sind kein Hauptnenner.
        ['1/(1000·x+Ans)', 1234567890123457, '1/(1000·x + 1.23456789012·10^15)'],
        ['1/(10000·x+Ans)', 3, '1/(10000·x + 3)'],
        ['(1+x/12)^7/(x²+Ans)', 1.0476190476190477, '(x/12 + 1)^7/(x^2 + 1.04761904762)'],
        ['((1+x/365)^365+Ans)^2', 1.0476190476190477, '((x/365 + 1)^365 + 1.04761904762)^2'],
    ])('steht %s mit ANS = %d als %s da', (source, value, expected) => {
        const { facts } = reportDerivative(source, 1, { value, exact: null });
        const own = facts.find(({ label }) => label === 'Funktion');
        expect(own === undefined ? '' : toText(own.content)).toBe(`f(x) ≈ ${expected}`);
    });

    it('steht auch in Ableitung und Stammfunktion ohne den Hauptnenner', () => {
        const slope = reportDerivative('√(Ans·x+13)', 1, {
            value: 0.004166666666666667,
            exact: null,
        });
        expect(toText(slope.result)).toBe('f′(x) ≈ 0.000577812704401/√(0.000320512820513·x + 1)');
        const area = reportAntiderivative('√(Ans·x+2·10^4)', {
            value: 0.004166666666666667,
            exact: null,
        });
        expect(toText(area.result)).toBe(
            '∫ 100·√(2)·√(2.08333333333·10^(−7)·x + 1) dx ≈ ' +
                '452548339.959·(2.08333333333·10^(−7)·x + 1)^(3/2) + C',
        );
    });

    it.each([
        [0.05123456789012345, '0.0512345678901'],
        [0.3333, '3333/10000'],
        // Hier ist der Hauptnenner mit 10¹¹ kürzer als die Ziffern, die der Rechner zeigt.
        [123456.78901234567, '123456.789012'],
        [1234567890.1234567, '1234567890.12'],
    ])('behält %d auch in der Ableitung von 1/(x+Ans)²', (value, expected) => {
        const { result } = reportDerivative('1/(x+Ans)^2', 1, { value, exact: null });
        expect(toText(result)).toBe(`f′(x) ≈ −2/(x + ${expected})^3`);
    });

    it('steht auch groß ohne Hauptnenner unter dem Bruchstrich und in der Wurzel', () => {
        const large = { value: 123456.78901234567, exact: null };
        const root = reportDerivative('√(x²+Ans)', 1, large).result;
        expect(toText(root)).toBe('f′(x) ≈ x/√(x^2 + 123456.789012)');
        const { result } = reportAntiderivative('x/(x²+Ans)^(3/2)', large);
        expect(toText(result)).toContain(' ≈ −1/√(x^2 + 123456.789012) + C');
    });
});

describe('Gerundeter Berührpunkt', () => {
    const pointOf = (source: string, x: string, ans: number | null = null): string => {
        const value = ans === null ? null : { value: ans, exact: null };
        const { facts } = reportTangent(source, x, value);
        return (
            facts.flatMap(({ label, content }) =>
                label === 'Berührpunkt' ? [toText(content)] : [],
            )[0] ?? ''
        );
    };

    // Sollwerte aus einer Rechnung mit ganzen Zahlen: 1,05^50 − 2 = 9,467399785753676…
    it.each([
        ['(1+x/100)^50-2', '5', '≈ P(5 | 9.46739978575)'],
        ['(1+x/365)^3650-3', '2', '≈ P(2 | 459387581.822)'],
        ['x^12-3x+1', '1.234', '≈ P(617/500 | 9.76557290218)'],
        ['x²', '3', 'P(3 | 9)'],
        ['(1+x/12)^40', '1', 'P(1 | (13/12)^40)'],
    ])('von %s bei %s: %s', (source, x, expected) => {
        expect(pointOf(source, x)).toBe(expected);
    });

    it('trägt ≈ auch neben einem kurzen gerundeten ANS', () => {
        expect(pointOf('x²', 'ans', 0.5)).toBe('≈ P(1/2 | 1/4)');
        expect(pointOf('x²', 'ans', 3.0928265277197395)).toBe('≈ P(3.09282652772 | 9.56557593057)');
    });

    it('aber nur vor Werten, nicht vor Worten', () => {
        const factOf = (source: string, name: string): string => {
            const { facts } = reportTangent(source, '1', { value: 0.5, exact: null });
            return (
                facts.flatMap(({ label, content }) =>
                    label === name ? [toText(content)] : [],
                )[0] ?? ''
            );
        };
        expect(factOf('|x-1|·2·Ans', 'Einseitige Ableitungen')).toBe('links −1, rechts 1');
        expect(factOf('x+Ans', 'Steigungswinkel')).toBe('≈ 45°');
    });

    it.each([
        ['x+1.0007^400-3', '2', 'y ≈ x − 1.67699978756'],
        ['3-x-1.05^400', '1', 'y ≈ −x − 299033348.249'],
        ['3-1.05^400', '1', 'y ≈ −299033348.249'],
    ])('und die Tangente an %s bei %s ohne die Faktoren 1 und 0: %s', (source, x, expected) => {
        expect(toText(reportTangent(source, x, null).result)).toBe(expected);
    });
});

describe('Aufwand beim Schreiben', () => {
    it('wächst bei verschachtelten Summen nicht mit jeder Ebene und wird gezählt', () => {
        const inner = '(((1+x/365)^365+1.05^90)^2+(1+x/12)^300)^2+(1+x/7)^200';
        const source = `(((${inner})^2+(1+x/100)^250)^2+(1+x/52)^260)^2`;
        const start = spentSteps();
        expect(written(source)).toBe(
            '((((((x/365 + 1)^365 + (21/20)^90)^2 + (x/12 + 1)^300)^2 + (x/7 + 1)^200)^2 + ' +
                '(x/100 + 1)^250)^2 + (x/52 + 1)^260)^2',
        );
        const steps = spentSteps() - start;
        expect(steps).toBeGreaterThan(10_000);
        expect(steps).toBeLessThan(300_000);
    });

    it('fällt beim zweiten Mal nicht mehr an', () => {
        const source = parseFunction('((1+x/365)^365/2+1.05^90)^3').term;
        const steps = withBudget(
            100_000,
            () => {
                writeTerm(source);
                const start = spentSteps();
                writeTerm(source);
                return spentSteps() - start;
            },
            () => null,
        );
        expect(steps).toBe(0);
    });

    it('zählt nicht zur Suche nach einer Stammfunktion', () => {
        // Die Stammfunktionen haben 200 bis 300 Summanden mit bis zu 615 Ziffern.
        for (const source of ['x^300·sin(x)', 'ln(x)^200', '(x²+π·x+e)^11·sin(x)']) {
            const { result, steps } = reportAntiderivative(source, null);
            expect(toText(result)).toMatch(/ \+ C$/);
            expect(steps.length).toBeGreaterThan(0);
        }
    });

    it('kostet auch in langen Rechenwegen nie das Ergebnis', () => {
        // ∫ xⁿ·e^(−x/7) dx endet mit −7ⁿ⁺¹·n!·e^(−x/7).
        const last = Array.from({ length: 250 }, (_, index) => 7n * BigInt(index + 1));
        const constant = last.reduce((a, b) => a * b, 7n);
        const { result } = reportAntiderivative('x^250·e^(-x/7)', null);
        expect(toText(result)).toContain(` − ${String(constant)}·e^(−x/7) + C`);
        // Sollwert aus einer Gauß-Quadratur mit 200 Bits
        const { value } = reportIntegral('((7x+5)^24+9)^4·e^(-x)', '0', '1.5', null);
        expect((value?.value ?? NaN) / 9.745098132397368e111).toBeCloseTo(1, 11);
    });
});
