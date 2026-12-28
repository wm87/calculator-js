/**
 * Funktionen für das Orakel: Jede kennt ihre Eingabe als Text und rechnet ihren Wert selbst aus, ohne
 * den Rechenkern zu benutzen. Zu jedem Wert gehört eine Schranke für seinen Rundungsfehler, damit
 * das Orakel Rauschen von falschen Aussagen unterscheiden kann.
 */
export interface Reading {
    /** `NaN`, wo die Funktion nicht erklärt ist */
    readonly value: number;
    readonly error: number;
}
export interface Measured {
    readonly source: string;
    readonly at: (x: number) => Reading;
}

const EPSILON = 2 ** -52;
const NOWHERE: Reading = { value: NaN, error: NaN };
/** Ob es dort einen Wert gibt und welchen, geht im Rundungsfehler unter. */
const UNKNOWN: Reading = { value: 0, error: Infinity };
/** Darunter verlieren Gleitkommazahlen ihre Ziffern; ein Ergebnis 0 kann auch Unterlauf sein. */
const TINY = 1e-300;

function reading(value: number, error: number): Reading {
    if (Number.isNaN(value)) return NOWHERE;
    // Nach einem Überlauf ist nur noch das Vorzeichen bekannt.
    if (Math.abs(value) === Infinity) return { value, error: Infinity };
    const underflow = value !== 0 && Math.abs(value) < TINY ? TINY : 0;
    return { value, error: error + 2 * EPSILON * Math.abs(value) + underflow };
}

export const x: Measured = { source: 'x', at: (value) => ({ value, error: 0 }) };

export const constant = (value: number, source = String(value).replace('e', 'E')): Measured => ({
    source: value < 0 ? `(${source})` : source,
    at: () => ({ value, error: Number.isInteger(value) ? 0 : EPSILON * Math.abs(value) }),
});

type Combine = (a: Reading, b: Reading) => Reading;
const binary =
    (write: (a: string, b: string) => string, combine: Combine) =>
    (a: Measured, b: Measured): Measured => ({
        source: write(a.source, b.source),
        at: (place) => {
            const [left, right] = [a.at(place), b.at(place)];
            if (Number.isNaN(left.value) || Number.isNaN(right.value)) return NOWHERE;
            const isOpen = left.error === Infinity || right.error === Infinity;
            return isOpen ? UNKNOWN : combine(left, right);
        },
    });

export const add = binary(
    (a, b) => `(${a}+${b})`,
    (a, b) => reading(a.value + b.value, a.error + b.error),
);
export const subtract = binary(
    (a, b) => `(${a}-${b})`,
    (a, b) => reading(a.value - b.value, a.error + b.error),
);
export const multiply = binary(
    (a, b) => `(${a})·(${b})`,
    (a, b) => {
        const value = a.value * b.value;
        const passed = a.error * Math.abs(b.value) + b.error * Math.abs(a.value);
        const isLost = value === 0 && a.value !== 0 && b.value !== 0;
        return reading(value, isLost ? TINY : passed + a.error * b.error);
    },
);
export const divide = binary(
    (a, b) => `(${a})/(${b})`,
    (a, b) => {
        if (Math.abs(b.value) <= b.error) return b.error === 0 ? NOWHERE : UNKNOWN;
        const value = a.value / b.value;
        return reading(value, (a.error + Math.abs(value) * b.error) / Math.abs(b.value));
    },
);
const pick =
    (name: 'max' | 'min'): Combine =>
    (a, b) => ({
        value: Math[name](a.value, b.value),
        error: Math.max(a.error, b.error),
    });
export const max = binary((a, b) => `max(${a}; ${b})`, pick('max'));
export const min = binary((a, b) => `min(${a}; ${b})`, pick('min'));

/** Funktion mit dem Betrag ihrer Steigung, die den Fehler des Arguments weitergibt */
const unary =
    (
        write: (u: string) => string,
        apply: (u: number) => number,
        slope: (u: number, value: number) => number,
    ) =>
    (u: Measured): Measured => ({
        source: write(u.source),
        at: (place) => {
            const inner = u.at(place);
            if (Number.isNaN(inner.value)) return NOWHERE;
            const value = apply(inner.value);
            const steepness = Math.abs(slope(inner.value, value));
            const passed = inner.error === 0 ? 0 : steepness * inner.error;
            return reading(value, Number.isNaN(passed) ? Infinity : passed);
        },
    });

export const sin = unary(
    (u) => `sin(${u})`,
    Math.sin,
    () => 1,
);
export const cos = unary(
    (u) => `cos(${u})`,
    Math.cos,
    () => 1,
);
const power = unary(
    (u) => `e^(${u})`,
    Math.exp,
    (_, value) => value,
);
export const exp = (u: Measured): Measured => {
    const { source, at } = power(u);
    return {
        source,
        at: (place) => {
            const { value, error } = at(place);
            return { value, error: value === 0 ? TINY : error };
        },
    };
};
/** Verlangt vom Argument, dass sein Vorzeichen feststeht. */
const signed =
    (apply: (u: Measured) => Measured) =>
    (u: Measured): Measured => {
        const { source, at } = apply(u);
        return {
            source,
            at: (place) => {
                const { value, error } = u.at(place);
                return error > 0 && Math.abs(value) <= error ? UNKNOWN : at(place);
            },
        };
    };
const logarithm = unary(
    (u) => `ln(${u})`,
    (u) => (u > 0 ? Math.log(u) : NaN),
    (u) => 1 / u,
);
export const ln = signed(logarithm);
export const root = signed(
    unary(
        (u) => `√(${u})`,
        Math.sqrt,
        (_, value) => 0.5 / value,
    ),
);
export const abs = unary(
    (u) => `|${u}|`,
    Math.abs,
    () => 1,
);
export const atan = unary(
    (u) => `arctan(${u})`,
    Math.atan,
    () => 1,
);
export const asin = unary(
    (u) => `arcsin(${u})`,
    Math.asin,
    (u) => 1 / Math.sqrt(1 - u * u),
);
export const cubeRoot = unary(
    (u) => `∛(${u})`,
    Math.cbrt,
    (u) => Math.abs(u) ** (-2 / 3) / 3,
);
export const raise = (u: Measured, exponent: number, source = String(exponent)): Measured => {
    const { source: written, at } = unary(
        (base) => `(${base})^(${source})`,
        (base) => (base === 0 && exponent < 0 ? NaN : base ** exponent),
        (base) => exponent * base ** (exponent - 1),
    )(u);
    return {
        source: written,
        at: (place) => {
            const { value, error } = at(place);
            const inner = u.at(place);
            const isLost = value === 0 && (inner.value !== 0 || inner.error > 0);
            const lost = Math.max(error, inner.error ** Math.abs(exponent), TINY);
            return { value, error: isLost ? lost : error };
        },
    };
};

/** Stufen verstärken jeden Fehler; dicht an einer Stufe ist der Wert offen. */
const step =
    (name: string, apply: (u: number) => number, distance: (u: number) => number) =>
    (u: Measured): Measured => ({
        source: `${name}(${u.source})`,
        at: (place) => {
            const { value, error } = u.at(place);
            if (Number.isNaN(value)) return NOWHERE;
            return { value: apply(value), error: distance(value) <= 4 * error ? 1 : 0 };
        },
    });
const toWhole = (u: number): number => Math.abs(u - Math.round(u));
export const floor = step('floor', Math.floor, toWhole);
export const ceil = step('ceil', Math.ceil, toWhole);
export const sign = step('sign', Math.sign, Math.abs);
export const modulo = (u: Measured, divisor: number): Measured => {
    const quotient = divide(u, constant(divisor));
    const rest = subtract(u, multiply(constant(divisor), floor(quotient)));
    return { source: `(${u.source} mod ${divisor})`, at: rest.at };
};

export const scale = (factor: number, u: Measured): Measured => multiply(constant(factor), u);
