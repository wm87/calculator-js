import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { knownTerm, place, tryOracle } from './known.ts';
import {
    add,
    arctangent,
    big,
    certainSignOf,
    exact,
    exponential,
    fromDouble,
    FUNCTIONS,
    gamma,
    known,
    logarithm,
    multiply,
    NOTHING,
    pi,
    rationalPower,
    scale,
    subtract,
    taylorAt,
    toDouble,
    topOf,
    withBits,
    type Big,
    type Estimate,
    type Known,
} from './oracle.ts';

/** Das Orakel prüft den Rechenkern; hier wird es selbst an Tabellenwerten und Gesetzen geprüft. */

function decimal(digits: string): Big {
    const [whole = '', fraction = ''] = digits.split('.');
    return big(BigInt(whole + fraction), 10n ** BigInt(fraction.length));
}

const isClose = (a: Big | null, b: Big | null, top: number): boolean =>
    a !== null && b !== null && topOf(subtract(a, b)) < top;

describe('Orakel', () => {
    it.each([
        ['π', pi(), '3.14159265358979323846264338327950288419716939937510582097494459'],
        ['γ', gamma(), '0.57721566490153286060651209008240243104215933593992359880576723'],
        [
            'e',
            exponential(big(1)),
            '2.71828182845904523536028747135266249775724709369995957496696763',
        ],
        [
            'ln 2',
            logarithm(big(2)),
            '0.69314718055994530941723212145817656807550013436025525412068001',
        ],
        [
            'erf 1',
            FUNCTIONS['erf']?.(big(1)),
            '0.84270079294971486934122063508260925929606699796630290845993789',
        ],
        [
            'Si 1',
            FUNCTIONS['Si']?.(big(1)),
            '0.94608307036718301494135331382317965781233795473811179047145477',
        ],
        ['Ci 1', FUNCTIONS['Ci']?.(big(1)), '0.33740392290096813466264620388915076999757803258573'],
        [
            'Ei 1',
            FUNCTIONS['Ei']?.(big(1)),
            '1.89511781635593675546652093433163426901706058173270759164622843',
        ],
    ])('kennt %s', (_, value, digits) => {
        expect(isClose(value ?? null, decimal(digits), -150)).toBe(true);
    });

    it('erfüllt die Funktionalgleichungen', async () => {
        const argument = fc.double({ min: 0.01, max: 20, noNaN: true }).map(fromDouble);
        const at = (name: string, x: Big): Big => FUNCTIONS[name]?.(x) ?? NOTHING;
        const square = (x: Big): Big => multiply(x, x);
        await fc.assert(
            fc.property(argument, argument, (a, b) => {
                const ln = logarithm(a);
                expect(isClose(ln && exponential(ln), a, -420)).toBe(true);
                const total = exponential(add(a, b));
                const parts = multiply(exponential(a), exponential(b));
                expect(topOf(subtract(total, parts))).toBeLessThan(topOf(total) - 420);
                expect(isClose(add(square(at('sin', a)), square(at('cos', a))), big(1), -430)).toBe(
                    true,
                );
                expect(isClose(at('tan', arctangent(a)), a, -400)).toBe(true);
                const power = ln && exponential(multiply(big(7, 3), ln));
                expect(isClose(rationalPower(a, 7n, 3n), power, -380)).toBe(true);
                const [cosh, sinh] = [at('cosh', a), at('sinh', a)];
                const size = topOf(square(cosh));
                expect(isClose(subtract(square(cosh), square(sinh)), big(1), size - 420)).toBe(
                    true,
                );
            }),
            { numRuns: 20 },
        );
    });

    it('rundet wie die Gleitkommazahlen', async () => {
        await fc.assert(
            fc.property(fc.double({ noNaN: true, noDefaultInfinity: true }), (x) => {
                expect(toDouble(fromDouble(x)) + 0).toBe(x + 0);
            }),
        );
        expect(toDouble(big(1, 3))).toBe(1 / 3);
        expect(toDouble(scale(big(1), 5000))).toBe(Infinity);
        expect(toDouble(scale(big(-1), -5000))).toBe(0);
    });

    const { x, pi: turn, number, sum, difference, product, quotient, power, call } = known;
    const [one, two] = [number(1), number(2)];
    const square = (f: Known): Known => power(f, 2);

    // Nach einer Auslöschung bleibt ein Rest mit zufälligem Vorzeichen, an dem nichts hängen darf.
    it.each([
        call('tan', call('arcsin', x)),
        call('√', call('tan', turn)),
        difference(product(call('√', two), call('√', two)), two),
        quotient(one, difference(sum(square(call('sin', x)), square(call('cos', x))), one)),
        call('ln', difference(one, call('tanh', number(316)))),
        call('ln', difference(sum(call('exp', number(400)), one), call('exp', number(400)))),
    ])('entscheidet über $source bei 1 nichts', ({ at }) => {
        expect(tryOracle(() => certainSignOf(at(big(1)) ?? exact(NOTHING)))).toBeUndefined();
    });

    it.each([
        [difference(call('√', number(4)), two), 0],
        [difference(product(sum(number(1, 2), number(1, 4)), number(4)), number(3)), 0],
        [call('arccos', x), 0],
        [call('ln', x), 0],
        [difference(call('exp', difference(x, one)), one), 0],
        [difference(power(number(4), 3, 2), number(8)), 0],
        [power(difference(call('tan', turn), number(1, 9)), 3), -1],
        [quotient(one, difference(x, one)), null],
        [call('ln', difference(one, x)), null],
        [call('arcsin', number(4, 3)), null],
        [call('√', difference(turn, number(4))), null],
    ])('kennt das Vorzeichen von $0.source bei 1: $1', ({ at }, expected) => {
        const value = at(big(1));
        expect(value === null ? null : certainSignOf(value)).toBe(expected);
    });

    it('nennt Fehlerschranken, die auch mit der doppelten Genauigkeit bestehen', async () => {
        await fc.assert(
            fc.property(knownTerm(Object.keys(FUNCTIONS), 3), place, ({ source, at }, position) => {
                const compute = (count: number): Estimate | null | undefined =>
                    tryOracle(() => withBits(count, () => at(fromDouble(position))));
                const [rough, fine] = [compute(256), compute(512)];
                if (rough === undefined || fine === undefined) return;
                const label = `${source} bei ${position}`;
                expect(rough === null, label).toBe(fine === null);
                if (rough === null || fine === null) return;
                const error = topOf(subtract(rough.value, fine.value));
                expect(error, label).toBeLessThanOrEqual(rough.errorTop);
            }),
            { numRuns: 200 },
        );
    });

    it('leitet ab', () => {
        const [value, slope, bend] = taylorAt(power(x, 3), big(2)) ?? [];
        expect(
            [value, slope, bend].map((estimate) => toDouble(estimate?.value ?? NOTHING)),
        ).toEqual([8, 12, 6]);
        expect(taylorAt(call('ln', sum(x, number(-1))), big(1))).toBeNull();
    });
});
