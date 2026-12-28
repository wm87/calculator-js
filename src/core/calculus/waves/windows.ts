import { erf } from '../special-functions.ts';

/** So viele Abschnitte breit ist ein Übergang, in dem sich jede Schwingung aufhebt. */
export const FADE = 48;
/** Fällt für `share` von 0 bis 1 von 1 auf 0, so sanft, dass beides auf 16 Stellen genau gilt */
export const fade = (share: number): number => 0.5 - 0.5 * erf(12 * share - 6);

/** Weiches Fenster über mehreren Abschnitten; `share` läuft darin von 0 bis 1. */
export interface Window {
    readonly count: number;
    readonly weightAt: (share: number) => number;
    /** Mittelwert der Gewichte */
    readonly mean: number;
    /** Ihre Varianz, gemessen in Abschnitten */
    readonly variance: number;
    /** So klein bleibt, gemessen an ∫ |g|, der Mittelwert einer Schwingung, die sich aufhebt. */
    readonly resolution: number;
}

/** Steigung von `fade` */
export const WIDE_WINDOW: Window = {
    count: FADE,
    weightAt: (share) => Math.exp(-((12 * share - 6) ** 2)),
    mean: Math.sqrt(Math.PI) / 12,
    variance: 8,
    resolution: 1e-9,
};

export const NARROW_WINDOW: Window = {
    count: 16,
    weightAt: (share) => Math.sin(Math.PI * share) ** 8,
    mean: 35 / 128,
    variance: 2.87,
    resolution: 1e-6,
};

/** Bereich, in dem sich der Abfall plötzlich ändert */
export interface Stretch {
    readonly from: number;
    readonly to: number;
}
