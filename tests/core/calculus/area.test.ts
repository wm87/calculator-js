import { describe, expect, it } from 'vitest';
import { toText } from '../../../src/core/calculus/notation.ts';
import { reportIntegral, type CalculusReport } from '../../../src/core/calculus/reports.ts';

const facts = (report: CalculusReport): Record<string, string> =>
    Object.fromEntries(report.facts.map(({ label, content }) => [label, toText(content)]));

/** Fläche, wie sie im Bericht steht; `NaN`, wenn die Zeile fehlt */
function shownArea(source: string, from: string, to: string): number {
    const found = facts(reportIntegral(source, from, to, null));
    const [value] = /[\d.]+$/.exec(found['Fläche zwischen Graph und x-Achse'] ?? '') ?? [];
    return Number(value ?? NaN);
}

describe('Fläche zwischen Graph und x-Achse', () => {
    it.each([
        ['x²-4', '0', '3', '23/3 ≈ 7.66666666667'],
        ['x³', '-1', '2', '17/4 = 4.25'],
        ['sin(x)-cos(x)', '0', 'π', '2·√(2) ≈ 2.82842712475'],
        ['ln(x)', '0', 'e', '2'],
        ['ln(x)', '0', '2', '2·ln(2) ≈ 1.38629436112'],
        ['ln(x)', '0', '3', '3·ln(3) − 1 ≈ 2.295836866'],
        ['√x·ln(x)', '0', '2', '(4·√(2)·(3·ln(2) − 2))/9 + 8/9 ≈ 0.938821024738'],
        ['1/√x-1', '0', '4', '2'],
        ['x·e^(-x)', '-1', '∞', '2'],
        ['x·e^(-x²)', '-∞', '∞', '1'],
        // An hebbaren Lücken geht die Fläche einfach weiter.
        ['sin(x)/x', '0', '2π', '2·Si(π) − Si(2·π) ≈ 2.28572252783'],
        ['(x²-1)/(x-1)-1', '-2', '3', '13/2 = 6.5'],
        // Fern von null liegen die Nullstellen weiter bei Vielfachen von π.
        ['sin(x)', '1000', '1003', 'cos(1000) + cos(1003) + 2 ≈ 1.88893876309'],
        ['sin(x)', '500', '503', '−cos(500) − cos(503) + 2 ≈ 1.94283316367'],
        ['sin(x)', '-1000', '-995', '−cos(1000) + cos(995) + 4 ≈ 2.80423173791'],
        ['sin(x)', '10000', '10003', '−cos(10000) − cos(10003) + 2 ≈ 1.96640039306'],
        [
            'x·cos(x)',
            '500',
            '503',
            'cos(500) + cos(503) + 500·sin(500) + 503·sin(503) + 319·π ≈ 938.535286353',
        ],
        // Ohne geschlossene Form bleibt ein gerundeter Wert.
        ['x^x-1', '1/2', '2', '≈ 1.13963058628'],
        ['cos(x)/√x', '0', '400', '≈ 25.8106967606'],
        // Sollwerte aus der Summe über die Halbwellen, etwa (2k + 1 − cos(wb − kπ))/w bei |sin(wx)|;
        // bei so vielen ist der Integrand selbst nur auf zwölf oder elf Ziffern genau.
        ['5·sin(1000x)', '0', '5', '≈ 15.915773342'],
        ['sin(2500x)', '0.3', '2', '≈ 1.08219507417'],
        ['x·sin(300x)', '0', '20', '≈ 127.33630683'],
        // Bei π/2 hebt sich der Term dreifach auf, dort täuscht Rundung einen Vorzeichenwechsel vor.
        ['3cos(x)+cos(3x)', '-π', '1', '3·sin(1) + sin(3)/3 + 16/3 ≈ 7.90478629044'],
        ['(3cos(x)+cos(3x))/(x-π/2)²', '0', '3', '≈ 5.27151323862'],
        // Sollwerte: Nullstellen durch Bisektion, dazwischen Simpson und tanh-sinh.
        ['tanh(10·(0.5-5cos(x)²))', '0', '10', '≈ 9.71986421735'],
        ['arctan(2-3cos(x-1)^60)', '0', '10', '≈ 10.279905303'],
        ['tanh(2-3sin(x)^200)', '0', '10', '≈ 9.31846095116'],
        // Hier ist der Integrand durch Auslöschung verrauscht.
        ['cos(x)·(1-erf(x/25))', '0', '100', '≈ 8.98394473859'],
        ['(e^(x/100000)-1)·erf(x+1)', '-1', '1', '≈ 0.00000658585983895'],
        ['(1-x/√(x²+5))·erf(0.2(x-642))·erf(x)', '300', '900', '≈ 0.00552122115737'],
        ['(cosh(x/400)-1)·cos(10x)', '0', '4.8', '≈ 0.000074850271036'],
        // Die Nullstellen liefert erst ein Polynom hohen Grades in sin x und cos x.
        ['sin(x)³+sin(2x)^60', '0', '100', '≈ 47.2984454522'],
        ['sin(x)^30+sin(2x)^41', '0', '100', '≈ 26.935401807'],
        // Ohne Vorzeichenwechsel ist die Fläche das Integral, bei unendlich vielen fehlt der Beweis.
        ['1/√x', '0', '1', undefined],
        ['e^(-x)·sin(x)', '0', '∞', undefined],
        ['sin(1/x)', '0', '1', undefined],
        ['x·sin(1/x)', '-1', '1', undefined],
    ])('gibt zu ∫ %s von %s bis %s die Fläche an, hier %s', (source, from, to, expected) => {
        const found = facts(reportIntegral(source, from, to, null));
        expect(found['Fläche zwischen Graph und x-Achse']).toBe(expected);
    });

    // Zu ∫ |g| dx fehlt neben der Stufe von tanh(100u) das 2·ln(2)/100-Fache von g, neben der von
    // erf(1000u) das 2/(1000·√π)-Fache.
    it.each([
        ['tanh(100(x-5))', '1', '100', 99 - Math.LN2 / 50],
        ['tanh(100(x-5))·x', '1', '100', 4999.5 - (5 * Math.LN2) / 50],
        [
            'tanh(100(x-6))·tanh(x)',
            '0',
            '20',
            Math.log(Math.cosh(20)) - (Math.tanh(6) * Math.LN2) / 50,
        ],
        [
            'erf(1000(x-9))·(2+sin(x))',
            '1',
            '100',
            198 +
                Math.cos(1) -
                Math.cos(100) -
                ((2 + Math.sin(9)) * 2) / (1000 * Math.sqrt(Math.PI)),
        ],
    ])('übersieht keine Stufe am Knick: ∫ |%s| von %s bis %s', (source, from, to, expected) => {
        expect(shownArea(source, from, to) / expected).toBeCloseTo(1, 11);
    });

    // Sollwerte aus einer zusammengesetzten Gauß-Legendre-Regel, nach x = tᵐ ohne Singularität
    it.each([
        ['erf(x-1)·x^(-3/4)', '0', '2', 3.178_963_610_797_961_5],
        ['erf(5(x-3))·x^(-0.7)', '0', '5', 5.297_503_634_894_623],
        ['erf(x-3)/(√x·√(6-x))', '0', '6', 2.757_585_188_625_364],
        ['erf(83(x-3.9354))·arctan(87.5(x-4.7769))/√x', '0', '5', 6.949_456_733_757_001_5],
    ])('kommt mit den Rechenschritten aus: ∫ |%s| von %s bis %s', (source, from, to, expected) => {
        expect(shownArea(source, from, to) / expected).toBeCloseTo(1, 11);
    });

    it.each([
        ['x^x-1', 0.5, 2, (x: number) => x ** x - 1],
        ['sin(x²)·e^x', 0, 2, (x: number) => Math.sin(x * x) * Math.exp(x)],
        ['x³-2x+1', -2, 2, (x: number) => x ** 3 - 2 * x + 1],
        ['cos(3x)-x/2', -1, 3, (x: number) => Math.cos(3 * x) - x / 2],
    ] as const)('misst die Fläche unter %s wie eine Summe über |f|', (source, from, to, f) => {
        const parts = 200_000;
        const width = (to - from) / parts;
        let total = 0;
        for (let index = 0; index <= parts; index += 1) {
            const weight = index === 0 || index === parts ? 1 : index % 2 === 0 ? 2 : 4;
            total += weight * Math.abs(f(from + index * width));
        }
        expect(shownArea(source, String(from), String(to))).toBeCloseTo((total * width) / 3, 8);
    });
});
