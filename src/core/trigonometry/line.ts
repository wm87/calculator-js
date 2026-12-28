import { operator, row, symbol, text, toText, type Notation } from '../calculus/notation.ts';
import type { Value } from '../calculus/value.ts';
import { mentionsAns } from '../expression/ans.ts';
import type { AngleUnit } from '../expression/evaluator.ts';
import { chain, writeNamed } from '../standard/result.ts';
import type { Analysis } from './analysis.ts';
import { writeAngleWithDecimal, writeWithDecimal } from './angle.ts';
import { ANGLES, SIDES, type Triangle } from './triangle.ts';

/** Wovon ein Ergebnis abhängt, in Klammern dahinter: ` (DEG, Ans ≈ 33.3333333333)` */
export function writeSetting(unit: AngleUnit, ans: Value | null): Notation {
    if (ans === null) return text(` (${unit})`);
    return row(text(` (${unit}, `), writeNamed(text('Ans'), ans), text(')'));
}

/** Die ganze Rechnung in einer Zeile, die auch anderswo stimmt: `sin(Ans) = 0.5 (DEG, Ans = 30)` */
export function writeLine({ line, unit }: Analysis, ans: Value | null): Notation {
    // Ein bloßer Winkel steht ausgerechnet da; ob ANS in ihn eingegangen ist, spielt keine Rolle mehr.
    return row(line, writeSetting(unit, mentionsAns(toText(line)) ? ans : null));
}

/** Seiten und Winkel in einer Zeile: `a = 3, b = 4, c = 5, α ≈ 36.8698976458°, …` */
export function writeTriangle({ sides, angles }: Triangle, unit: AngleUnit): Notation {
    const parts = [
        ...SIDES.map((name) => chain(symbol(name), writeWithDecimal(sides[name]))),
        ...ANGLES.map((name) => chain(symbol(name), writeAngleWithDecimal(angles[name], unit))),
    ];
    return row(
        ...parts.flatMap((part, index) => (index === 0 ? [part] : [operator(', '), part])),
        writeSetting(unit, null),
    );
}
