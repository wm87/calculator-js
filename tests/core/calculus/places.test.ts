import { describe, expect, it } from 'vitest';
import {
    breaksIn,
    distinct,
    placesIn,
    type Place,
} from '../../../src/core/calculus/definite/places.ts';
import type { Piece } from '../../../src/core/calculus/definite/pieces.ts';
import { term } from './arbitrary.ts';

const between = (from: number, to: number): Piece => ({
    from: { value: from, exact: null },
    to: { value: to, exact: null },
});
const find = (source: string, from: number, to: number): readonly Place[] =>
    placesIn(term(source), between(from, to));

describe('Stufen und Glocken im Term', () => {
    it.each<[string, number, number, readonly number[]]>([
        ['tanh(300(x-32.2))·tanh(300(x-32.4))', 0, 100, [32.2, 32.4]],
        ['erf(200(x-20))/(1+x²)', 0, Infinity, [20]],
        ['Si(100(x-3))', 0, 9, [3]],
        ['1/(1+e^(300(x-3)))', 0, 10, [3]],
        ['e^(-e^(-80(x-3)))', 0, 10, [3]],
        ['e^(-(50(x-3))²)', 0, 10, [3]],
        ['1/((x-7)²+0.0001)', -Infinity, Infinity, [7]],
        ['(x-18.2)/√((x-18.2)²+0.0001)', 0, 100, [18.2]],
        ['tanh(100(x²-2))', -5, 5, [-Math.SQRT2, Math.SQRT2]],
        ['arctan(500(ln(x)-1))', 1, 50, [Math.E]],
        // Das Argument wird nicht null, kommt ihm aber nahe.
        ['tanh(1000(x-3)²+1)', 0, Infinity, [3]],
        ['1/(1+e^((20(x-50))²+1))', 0, 100, [50]],
        // Um die Mitte bei 0 oder 5 ändert sich lange nichts, erst an den Flanken.
        ['1-erf(x^150)', 0, 50, [1]],
        ['e^(-(x-5)^500)', 0, 50, [4, 6]],
        ['1/(1+(x/30)^2001)', 0, 100, [30]],
        // Hier liegt die Mitte außerhalb des Bereichs.
        ['e^(-x^150)', 0.5, 50, [1]],
        ['e^(-(3/x)^300)', 0, 100, [3]],
        ['ln(2-1/(1+(x-2.77)²)^50000)', 0, 10, [2.77]],
        ['cos(x)^10000·erf(x)', 1, 8, [Math.PI, 2 * Math.PI]],
    ])('liest die Stellen von %s zwischen %s und %s ab', (source, from, to, expected) => {
        const places = find(source, from, to);
        expect(places).toHaveLength(expected.length);
        for (const [index, position] of expected.entries()) {
            expect(places[index]?.at).toBeCloseTo(position, 12);
        }
    });

    // Eine Breite hinter der Stelle ist das Argument der Stufe 1, der Exponent der Glocke −1 und der
    // Nenner doppelt so groß.
    it.each([
        ['tanh(300(x-32))', 1 / 300],
        ['tanh(300·(x²-1024))', 1 / 300 / 64],
        ['tanh((300(x-32))³)', 1 / 300],
        ['e^(-(300(x-32))²)', 1 / 300],
        ['e^(-(300(x-32))^4)', 1 / 300],
        ['1/((x-32)²+0.0004)', 0.02],
        ['√((x-32)²+0.0004)', 0.02],
        ['tanh((300(x-32))²+1/2)', 1 / 300],
        // Wächst der Nenner um den N-ten Teil, ist (1 + 1/N)ᴺ ≈ e.
        ['1/(1+(x-32)²)^10000', 0.01],
        ['cos(x-32)^10000', Math.sqrt(2 / 10_000)],
        ['e^(-(x/32)^150)', 32 * (2 ** (1 / 150) - 1)],
        // An der Flanke ist 0,5²⁰⁰⁰ kleiner als jede Gleitkommazahl.
        ['arctan((2x)^2000)', 0.5 * (2 ** (1 / 2000) - 1)],
    ])('misst die Breite von %s', (source, expected) => {
        const [place] = find(source, 0, 100);
        expect((place?.width ?? NaN) / expected).toBeGreaterThan(0.95);
        expect((place?.width ?? NaN) / expected).toBeLessThan(1.05);
    });

    it.each([
        ['tanh(x-5)', 0, 9],
        ['1/(1+x²)', 0, Infinity],
        ['e^(-x)·x²', 0, Infinity],
        ['sin(300x)', 0, 10],
        ['x^3000', 0, 1],
        // Kleine Potenzen ändern sich nicht viel schneller als ihre Basis.
        ['sin(x)²·(x²+1)³', 0, 100],
        // Bei 1/(4 − x²) und e^(x²) ist der Scheitel keine schmale Stelle.
        ['1/(4-x²)', -1, 1],
        ['e^(x²)', -5, 5],
        // Die Basis reicht bis null: eine Singularität und keine Glocke
        ['((x-3)²)^(-1/3)', 0, 10],
    ])('findet in %s zwischen %s und %s nichts Schmales', (source, from, to) => {
        expect(find(source, from, to)).toEqual([]);
    });

    it('wiederholt die Stellen einer Schwingung mit ihrer Periode', () => {
        const places = find('e^(-10000·sin(5x)²)', 1, 199);
        const first = Math.ceil(5 / Math.PI);
        const count = Math.floor((5 * 199) / Math.PI) - first + 1;
        expect(places).toHaveLength(count);
        for (const [index, { at }] of places.entries()) {
            expect(at).toBeCloseTo(((first + index) * Math.PI) / 5, 10);
        }
    });

    it('behält von Stellen, die ineinanderliegen, die schmalste', () => {
        const [narrow, wide, apart] = [
            { at: 3, width: 0.01 },
            { at: 3.05, width: 0.1 },
            { at: 4, width: 0.1 },
        ];
        expect(distinct([apart, wide, narrow])).toEqual([narrow, apart]);
    });

    it('nennt für Schwingungen auch breite Stufen, solange sie im Takt der Schwingung zu spüren sind', () => {
        const source = 'cos(x)·(1-tanh((x-200)/90))/(1+e^(x-300))';
        expect(find(source, 0, Infinity).map(({ at }) => at)).toEqual([300]);
        expect(breaksIn(term(source), between(0, Infinity), 10)).toEqual([200, 300]);
        expect(breaksIn(term(source), between(0, Infinity), Math.PI)).toEqual([300]);
    });
});
