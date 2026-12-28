import { beforeEach, describe, expect, it, vi } from 'vitest';
import { spentSteps, withBudget } from '../../../src/core/budget.ts';
import { estimateImproper, estimateProper } from '../../../src/core/calculus/definite/estimate.ts';
import { reportIntegral } from '../../../src/core/calculus/reports.ts';
import { fromTerm } from '../../../src/core/calculus/value.ts';
import { constant, term } from './arbitrary.ts';

/** Zählt jeden Funktionswert; so prüft der Test den Aufwand, ohne auf die Uhr zu sehen. */
const calls = vi.hoisted(() => ({ count: 0, jets: 0 }));
vi.mock('../../../src/core/calculus/numeric.ts', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/core/calculus/numeric.ts')>();
    const toFunction: typeof actual.toFunction = (source) => {
        const f = actual.toFunction(source);
        return (x) => {
            calls.count += 1;
            return f(x);
        };
    };
    return { ...actual, toFunction };
});
vi.mock('../../../src/core/calculus/range.ts', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/core/calculus/range.ts')>();
    const buildJet: typeof actual.buildJet = (...task) => {
        calls.jets += 1;
        return actual.buildJet(...task);
    };
    return { ...actual, buildJet };
});

beforeEach(() => {
    calls.count = 0;
    calls.jets = 0;
});

describe('Aufwand bestimmter Integrale', () => {
    it.each([
        ['sin(1/x)', '0', '1'],
        ['sin(π/x)', '0', '1'],
        ['x·sin(1/x)', '-1', '1'],
        ['sin(1/x)²-1/2', '0', '1'],
        ['sin(1/(x-1))', '0', '2'],
        ['|sin(π/x)|', '0', '1'],
        ['ln(x)·cos(x)', '0', '5000'],
        ['C(x)-1/2', '0', '20'],
    ])('bleibt bei ∫ %s von %s bis %s beschränkt', (source, from, to) => {
        const start = spentSteps();
        reportIntegral(source, from, to, null);
        expect(calls.count).toBeGreaterThan(1000);
        expect(calls.count).toBeLessThan(2_000_000);
        expect(spentSteps() - start).toBeLessThan(700_000);
    });

    it('rechnet nicht nach, wo der Integrand sicher verschwindet', () => {
        const start = spentSteps();
        const source = '(1-erf(100(x-20)))·√(1+x)/(1+e^(50(x-60)))';
        expect(reportIntegral(source, '0', '100', null).value?.value).toBeCloseTo(
            126.978_791_581,
            8,
        );
        expect(spentSteps() - start).toBeLessThan(100_000);
    });

    // Rauschen wird durch Halbieren nicht kleiner; die Quadratur muss es erkennen und aufhören.
    it.each([
        ['(√(x²+5)-x)·tanh(0.01(x-1230))', '800', '1600', -0.404_136_9],
        ['(√(x+1)-√x)·tanh(0.0002(x-164000))', '100000', '200000', -46.419_314],
        ['(1-cos(2/x))·ln(x)', '1000', '5000', 0.012_008_633_1],
    ])('halbiert bei Auslöschung in %s nicht endlos', (source, from, to, expected) => {
        const start = spentSteps();
        const { value } = reportIntegral(source, from, to, null);
        expect((value?.value ?? NaN) / expected).toBeCloseTo(1, 6);
        expect(spentSteps() - start).toBeLessThan(150_000);
    });

    it('misst Rauschen nur, wo es über einen Abschnitt noch entscheidet', () => {
        // Hier gelten Tausende Abschnitte schon als genau; ihr Budget braucht die ferne Stufe.
        const { value } = reportIntegral('cos(3x)/(1-x)^2·(2+tanh((-x-5000)/30))', '-∞', '0', null);
        expect(value?.value).toBeCloseTo(0.124_126_867_924, 11);
    });

    it('schließt nichts ein, was über jede Gleitkommazahl hinausgeht', () => {
        const { value } = reportIntegral('cos(x+1000)·e^(-x)', '-16314', '-16313', null);
        expect(value?.value).toBe(Infinity);
        expect(calls.jets).toBeLessThan(1000);
    });

    it('zählt Funktionswerte im Budget und gibt danach auf', () => {
        const [from, to] = [constant('0'), constant('3')].map(fromTerm);
        if (from === undefined || to === undefined) throw new TypeError('Grenzen fehlen');
        const [plain, special] = [term('sin(1/x)·e^x'), term('S(x)·e^x')];
        for (const { steps, estimate } of [
            { steps: 30_000, estimate: () => estimateImproper(plain, [{ from, to }]) },
            // Ganz gerechnet kostet dieses Integral einige Tausend Schritte.
            { steps: 2000, estimate: () => estimateProper(special, from, to, []) },
        ]) {
            const start = spentSteps();
            const error = withBudget(
                steps,
                () => estimate()?.error,
                () => undefined,
            );
            expect(error).toBe(Infinity);
            expect(spentSteps() - start).toBeLessThan(steps);
        }
    });
});
