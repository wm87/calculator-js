import { CalculatorError } from '../../errors.ts';
import { certainSign } from '../precise.ts';
import {
    fraction,
    hasSpecialFunction,
    integer,
    ONE,
    power,
    replace,
    subtermsOf,
    subtract,
    TWO,
    X,
    type Term,
} from '../term.ts';

type Special = Extract<Term, { type: 'function' }>;

const isSpecial = (term: Term): term is Special =>
    term.type === 'function' && hasSpecialFunction(term) && !hasSpecialFunction(term.argument);

/** Steckt eine Integralfunktion in einer anderen Funktion wie in ln(erf(x)), gilt der Satz nicht. */
const isNested = (term: Term): boolean =>
    (term.type === 'function' && hasSpecialFunction(term.argument)) ||
    (term.type === 'power' && hasSpecialFunction(term.exponent));

/** Stellen, an denen die Beweise gesucht werden; eine genügt. */
const SAMPLES = [integer(2), integer(3), fraction(1, 2), integer(-2)];

function isProvenAt(prove: (x: Term) => boolean): boolean {
    return SAMPLES.some((x) => {
        try {
            return prove(x);
        } catch (error) {
            // Dort ist ein Teil nicht definiert.
            if (error instanceof CalculatorError) return false;
            throw error;
        }
    });
}

const isNonzero = (constant: Term): boolean => (certainSign(constant) ?? 0) !== 0;

/** Bis auf Ei sind alle Integralfunktionen gerade oder ungerade; erf(−x) ist nichts Neues. */
function areIndependent(a: Special, b: Special): boolean {
    if (a.name !== b.name) return true;
    const normalize = (term: Term): Term => (a.name === 'Ei' ? term : power(term, TWO));
    const difference = subtract(normalize(a.argument), normalize(b.argument));
    return isProvenAt((x) => isNonzero(replace(difference, X, x)));
}

/**
 * Ob die Funktion beweisbar nicht elementar ist. Integralfunktionen mit verschiedenen Argumenten
 * sind nach Liouville und Ostrowski über den elementaren Funktionen algebraisch unabhängig. Es
 * genügt also, dass der Term von einer von ihnen wirklich abhängt und keine versteckte Null vor
 * ihr steht.
 */
export function isProvablyNonElementary(term: Term): boolean {
    const parts = subtermsOf(term).filter((part) => !part.isConstant);
    if (parts.some(isNested)) return false;
    const specials = parts.filter(isSpecial);
    const distinct = [...new Map(specials.map((part) => [part.key, part])).values()];
    const areAllIndependent = distinct.every((a, index) =>
        distinct.slice(index + 1).every((b) => areIndependent(a, b)),
    );
    if (!areAllIndependent) return false;
    const fill = (chosen: Special, value: Term): Term =>
        distinct.reduce((rest, part) => replace(rest, part, part === chosen ? value : ONE), term);
    return distinct.some((part) => {
        const change = subtract(fill(part, TWO), fill(part, ONE));
        return isProvenAt((x) => isNonzero(replace(change, X, x)));
    });
}
