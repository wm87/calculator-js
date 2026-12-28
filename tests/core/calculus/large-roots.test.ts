import { describe, expect, it } from 'vitest';
import { powerFunction } from '../../../src/core/calculus/term.ts';
import { toText } from '../../../src/core/calculus/notation.ts';
import { reportIntegral } from '../../../src/core/calculus/reports.ts';
import { rational } from '../../../src/core/exact/rational.ts';
import { createPlotFunction } from '../../../src/core/curve/plot-function.ts';
import { discuss } from '../../../src/core/curve/discussion.ts';

describe('Wurzeln am Rand des Zahlenbereichs', () => {
    it.each([5n, 6n, 7n, 10n, 11n, 13n, 20n, 60n, 10n ** 6n, 10n ** 18n, 10n ** 20n])(
        'weicht bei Nenner %s nirgends von der einfachen Potenz ab',
        (degree) => {
            const root = powerFunction(rational(1n, degree));
            for (let exponent = -323; exponent <= 308; exponent += 1) {
                const base = Number(`1.7e${exponent}`);
                expect(Math.abs(root(base) / base ** (1 / Number(degree)) - 1)).toBeLessThan(1e-12);
            }
        },
    );
    it.each([
        ['arctan((e^x+1)^(1/5))/(x²+1)', '0', '∞', / ≈ 1\.56436192797$/],
        ['erf((e^x+1)^(1/5))/(1+x²)', '0', '∞', / ≈ 1\.48253574452$/],
        ['tanh((x^100+1)^(1/5))·x', '0', '1000', / ≈ 499999\.877331$/],
        ['x^(10^400/3)', '0', '1', / ≈ 3·10\^\(−400\)$/],
    ])('∫ %s von %s bis %s', (source, from, to, shown) => {
        expect(toText(reportIntegral(source, from, to, null).result)).toMatch(shown);
    });
    it('bespricht auch Exponenten jenseits der Gleitkommazahlen', () => {
        expect(() => discuss(createPlotFunction('x^(10^310/3)'), { from: 0, to: 2 })).not.toThrow();
    });
});
