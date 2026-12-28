import { describe, expect, it } from 'vitest';
import { toText } from '../../../src/core/calculus/notation.ts';
import {
    reportAntiderivative,
    reportDerivative,
    reportIntegral,
    reportTangent,
    type CalculusReport,
} from '../../../src/core/calculus/reports.ts';
import { constant } from './arbitrary.ts';

const result = (report: CalculusReport): string => toText(report.result);
const facts = (report: CalculusReport): Record<string, string> =>
    Object.fromEntries(report.facts.map(({ label, content }) => [label, toText(content)]));

describe('gerundetes ANS', () => {
    const ans = { value: 3.0928265277197395, exact: null };
    const reports = (): readonly CalculusReport[] => [
        reportDerivative('ans·x²', 1, ans),
        reportDerivative('√(x²+ans)', 2, ans),
        reportTangent('x²', 'ans', ans),
        reportTangent('|x-ans|', 'ans', ans),
        reportAntiderivative('1/(x²+ans)', ans),
        reportAntiderivative('ans·x', ans),
        reportIntegral('ans·x', '0', '2', ans),
        reportIntegral('x²', '0', 'ans', ans),
    ];

    it.each([
        [() => reportDerivative('ans·x²', 1, ans), 'f′(x) ≈ 6.18565305544·x'],
        [() => reportTangent('x²', 'ans', ans), 'y ≈ 6.18565305544·x − 9.56557593057'],
        [
            () => reportAntiderivative('1/(x²+ans)', ans),
            '∫ 1/(x^2 + 3.09282652772) dx ≈ 0.56862011539·arctan(0.56862011539·x) + C',
        ],
        [
            () => reportIntegral('ans·x', '0', '2', ans),
            '∫[0; 2] 3.09282652772·x dx ≈ 6.18565305544',
        ],
        // Die Näherung wiederholt den Wert nicht mit aufgefüllten Nullen.
        [
            () => reportIntegral('x-ans', '0', '3', { value: 1e15, exact: null }),
            '∫[0; 3] (x − 1·10^15) dx ≈ −3·10^15',
        ],
        [
            () => reportIntegral('x-ans', '0', '3', { value: 123456789012345680, exact: null }),
            '∫[0; 3] (x − 1.23456789012·10^17) dx ≈ −3.70370367037·10^17',
        ],
        [
            () => reportIntegral('ans·sin(x)', '0', '1', { value: 1e15, exact: null }),
            '∫[0; 1] 1·10^15·sin(x) dx ≈ 1·10^15·(1 − cos(1)) ≈ 4.59697694132·10^14',
        ],
        // Mit wenigen Ziffern ist auch der Bruch nur so genau wie ANS.
        [
            () => reportIntegral('ans·x', '0', '1', { value: 0.3333, exact: null }),
            '∫[0; 1] (3333·x)/10000 dx ≈ 3333/20000 ≈ 0.16665',
        ],
    ])('%#: schreibt das Ergebnis mit ≈ und ohne lange Brüche', (compute, expected) => {
        expect(result(compute())).toBe(expected);
    });

    it('kennzeichnet auch Angaben und Rechenweg, etwa die Normale und F', () => {
        const tangent = facts(reportTangent('x²', 'ans', ans));
        expect(tangent['Normale']).toBe('y ≈ 10.0655759306 − 0.161664417813·x');
        expect(tangent['Steigung']).toBe('f′(3.09282652772) ≈ 6.18565305544');
        const integral = facts(reportIntegral('ans·x', '0', '2', ans));
        expect(integral['Stammfunktion']).toBe('F(x) ≈ 1.54641326386·x^2');
    });

    it('setzt nirgends „=“ zwischen gerundete Zahlen und schreibt keine langen Ziffernfolgen', () => {
        for (const report of reports()) {
            const lines = [
                report.result,
                report.summary,
                ...report.facts
                    .filter(({ label, tone }) => tone !== 'proof' && !label.startsWith('ANS'))
                    .map(({ content }) => content),
                ...report.steps.slice(1).map(({ formula }) => formula),
            ].map(toText);
            for (const line of lines) {
                expect(line).not.toMatch(/\d{13}/);
                if (/\d\.\d{6}/.test(line)) expect(line).not.toMatch(/ = .*\d\.\d{6}/);
            }
        }
    });

    it('sagt, womit gerechnet wurde, und gibt den Wert als gerundet weiter', () => {
        const note = 'gerechnet mit 3.0928265277197395';
        for (const report of reports()) {
            expect(facts(report)['ANS ist gerundet']).toBe(note);
            expect(report.steps[0]?.rule).toBe('ANS ist gerundet');
            expect(report.value?.exact ?? null).toBeNull();
        }
    });

    it('lässt Rechnungen ohne ANS und mit genauem ANS, wie sie sind', () => {
        const exact = { value: 0.5, exact: constant('1/2') };
        expect(result(reportDerivative('ans·x²', 1, exact))).toBe('f′(x) = x');
        expect(reportDerivative('x²/7', 2, ans)).toEqual(reportDerivative('x²/7', 2, null));
        expect(facts(reportAntiderivative('x²', ans))['ANS ist gerundet']).toBeUndefined();
    });
});
