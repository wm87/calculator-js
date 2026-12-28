/**
 * Integralfunktionen mit voller Gleitkommagenauigkeit. Jede Reihe wird nur dort benutzt, wo sich
 * ihre Glieder nicht gegenseitig auslöschen; darüber hinaus übernehmen Kettenbrüche.
 */

const EULER_GAMMA = 0.577_215_664_901_532_9;
const TWO_OVER_ROOT_PI = 2 / Math.sqrt(Math.PI);
const MAX_ITERATIONS = 2000;
const TINY = 1e-300;
/**
 * Weiter außen unterscheidet sich Si von seinem Grenzwert um weniger als die letzte Stelle. Der
 * Kettenbruch liefe über, bräche nie ab und wäre dann falsch.
 */
const FAR = 1e20;

/** Summiert, bis ein Glied nichts mehr beiträgt. `next` liefert das Glied mit der Nummer n ≥ 1. */
function sumSeries(first: number, next: (n: number) => number): number {
    let total = first;
    for (let n = 1; n < MAX_ITERATIONS; n += 1) {
        const term = next(n);
        total += term;
        if (Math.abs(term) <= Math.abs(total) * Number.EPSILON * 0.25) break;
    }
    return total;
}

type Complex = readonly [re: number, im: number];

const times = ([a, b]: Complex, [c, d]: Complex): Complex => [a * c - b * d, a * d + b * c];
const inverse = ([a, b]: Complex): Complex => {
    const norm = a * a + b * b;
    return [a / norm, -b / norm];
};

/** Kettenbruch 1/(b₀ + a₁/(b₁ + a₂/(b₂ + …))) mit bₙ = b₀ + n·step nach dem Verfahren von Lentz. */
function continuedFraction(
    start: Complex,
    step: number,
    numerator: (n: number) => number,
): Complex {
    let b = start;
    let c: Complex = [1 / TINY, 0];
    let d = inverse(b);
    let result = d;
    for (let n = 1; n < MAX_ITERATIONS; n += 1) {
        const a = numerator(n);
        b = [b[0] + step, b[1]];
        d = inverse([a * d[0] + b[0], a * d[1] + b[1]]);
        const [re, im] = inverse(c);
        c = [b[0] + a * re, b[1] + a * im];
        const change = times(c, d);
        result = times(result, change);
        if (Math.abs(change[0] - 1) + Math.abs(change[1]) < 4 * Number.EPSILON) break;
    }
    return result;
}

/** Fehlerfunktion 2/√π · ∫₀ˣ e^(−t²) dt */
export function erf(x: number): number {
    const size = Math.abs(x);
    if (!(size < 6)) return Math.sign(x);
    let term = size;
    const series = sumSeries(term, (n) => (term *= (2 * size * size) / (2 * n + 1)));
    return Math.sign(x) * TWO_OVER_ROOT_PI * Math.exp(-size * size) * series;
}

/** Imaginäre Fehlerfunktion 2/√π · ∫₀ˣ e^(t²) dt */
export function erfi(x: number): number {
    // Die Potenzen in der Reihe werden größer als ihr Ergebnis und dürfen nicht vor ihm überlaufen.
    const scale = Math.abs(x) > 20 ? 2 ** 10 : 1;
    let power = x / scale;
    const series = sumSeries(power, (n) => (power *= (x * x) / n) / (2 * n + 1));
    return TWO_OVER_ROOT_PI * series * scale;
}

/** Integralkosinus und Integralsinus für x > 2 aus dem gemeinsamen Kettenbruch von E₁(ix) */
function trigonometricIntegrals(x: number): Complex {
    const fraction = continuedFraction([1, x], 2, (n) => -n * n);
    const [re, im] = times([Math.cos(x), -Math.sin(x)], fraction);
    return [-re, Math.PI / 2 + im];
}

/** Integralsinus ∫₀ˣ sin(t)/t dt */
export function Si(x: number): number {
    const size = Math.abs(x);
    if (size > FAR) return (Math.sign(x) * Math.PI) / 2;
    if (size > 2) return Math.sign(x) * trigonometricIntegrals(size)[1];
    let power = x;
    return sumSeries(x, (n) => {
        power *= (-x * x) / (2 * n * (2 * n + 1));
        return power / (2 * n + 1);
    });
}

/** Integralkosinus γ + ln x + ∫₀ˣ (cos(t) − 1)/t dt für x > 0 */
export function Ci(x: number): number {
    if (!(x > 0)) return NaN;
    if (x === Infinity) return 0;
    // Das nächste Glied, cos(x)/x², ist im Vergleich nicht mehr zu sehen.
    if (x > FAR) return Math.sin(x) / x;
    if (x > 2) return trigonometricIntegrals(x)[0];
    let power = 1;
    return sumSeries(EULER_GAMMA + Math.log(x), (n) => {
        power *= (-x * x) / (2 * n * (2 * n - 1));
        return power / (2 * n);
    });
}

/** Integralexponentialfunktion, Hauptwert von ∫ e^t/t dt von −∞ bis x */
export function Ei(x: number): number {
    if (x === 0) return NaN;
    if (x < -1) {
        if (x < -745) return 0;
        const [value] = continuedFraction([1 - x, 0], 2, (n) => -n * n);
        return -value * Math.exp(x);
    }
    if (x > 40) {
        // Asymptotische Reihe; sie wird abgebrochen, bevor ihre Glieder wieder wachsen.
        let term = 1;
        let total = 1;
        for (let n = 1; n < x && Math.abs(term) > Number.EPSILON; n += 1) {
            term *= n / x;
            total += term;
        }
        // eˣ läuft schon über, wenn eˣ/x noch eine gewöhnliche Zahl ist.
        const shift = x > 700 ? 16 : 0;
        return (Math.exp(x - shift) / x) * total * Math.exp(shift);
    }
    let power = 1;
    return sumSeries(EULER_GAMMA + Math.log(Math.abs(x)), (n) => (power *= x / n) / n);
}

/**
 * x² mod 4 für 1 < x < 2⁵³. Mehr geht in cos(πx²/2) nicht ein, und x² selbst hätte für große x schon
 * die Stellen verloren, auf die es ankommt.
 */
function squareModFour(x: number): number {
    // Zerlegung nach Dekker: x = high + low mit so kurzen Mantissen, dass alle Produkte genau sind
    const shifted = x * (2 ** 27 + 1);
    const high = shifted - (shifted - x);
    const low = x - high;
    const square = x * x;
    const lost = high * high - square + 2 * high * low + low * low;
    return (square % 4) + lost;
}

/** Ab hier weichen C und S um weniger als eine Einheit der letzten Stelle von ½ ab. */
const FRESNEL_LIMIT = 2 ** 53;

/** Fresnel-Integrale C(x) und S(x) von cos(πt²/2) und sin(πt²/2) */
function fresnel(x: number): Complex {
    const size = Math.abs(x);
    const sign = Math.sign(x);
    if (size >= FRESNEL_LIMIT) return [sign / 2, sign / 2];
    const angle = (Math.PI / 2) * size * size;
    if (size < 1.6) {
        let [cosine, sine] = [size, 0];
        let power = size;
        for (let n = 1; n < MAX_ITERATIONS; n += 1) {
            power *= angle / n;
            const term = power / (2 * n + 1);
            // Vorzeichenfolge der Potenzen von i: +, +, −, −
            const signed = n % 4 < 2 ? term : -term;
            if (n % 2 === 1) sine += signed;
            else cosine += signed;
            if (term < Number.EPSILON * 0.1 * Math.min(cosine, 1)) break;
        }
        return [sign * cosine, sign * sine];
    }
    const fraction = continuedFraction([1, -2 * angle], 4, (n) => -(2 * n - 1) * (2 * n));
    const scaled = times([size, -size], fraction);
    const phase = (Math.PI / 2) * squareModFour(size);
    const [re, im] = times([Math.cos(phase), Math.sin(phase)], scaled);
    const [cosine, sine] = times([0.5, 0.5], [1 - re, -im]);
    return [sign * cosine, sign * sine];
}

export function fresnelC(x: number): number {
    return fresnel(x)[0];
}

export function fresnelS(x: number): number {
    return fresnel(x)[1];
}
