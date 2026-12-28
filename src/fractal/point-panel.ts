import type { Notation } from '../core/calculus/notation.ts';
import { operator, row, superscript, symbol, text } from '../core/calculus/notation.ts';
import { toSuperscript } from '../core/exact/decimal.ts';
import { decimalsOf } from '../core/fractal/exact-orbit.ts';
import type { Fact } from '../core/fractal/image-facts.ts';
import { FRACTALS, type Complex, type Family, type Plane } from '../core/fractal/kinds.ts';
import { magnitude, type Component } from '../core/fractal/nucleus.ts';
import type { Fate, PointReport } from '../core/fractal/point.ts';
import { decimalsFor, writePoint } from '../core/fractal/region.ts';
import { formatNumber, placeOf, powerOfTen } from '../core/number-format.ts';
import { h } from '../ui/dom.ts';
import { renderFormula } from '../ui/mathml.ts';
import { renderSteps } from '../ui/report.ts';
import { svg } from '../ui/svg.ts';

const SUBSCRIPTS = '₀₁₂₃₄₅₆₇₈₉';
const toSubscript = (value: number): string =>
    Array.from(String(value), (digit) => SUBSCRIPTS[Number(digit)] ?? digit).join('');

function write(value: number, digits = 6): string {
    const size = Math.abs(value);
    if (size === 0 || (size >= 1e-3 && size < 1e6)) {
        return formatNumber(value, digits).replace('-', '−');
    }
    const [mantissa = '', exponent = '0'] = value.toExponential(digits - 1).split('e');
    return `${formatNumber(Number(mantissa), digits).replace('-', '−')}·10${toSuperscript(Number(exponent))}`;
}
/** 10^logarithm; auch wenn die Potenz für eine Gleitkommazahl zu klein ist */
function writePower(logarithm: number): string {
    if (logarithm > -300) return write(10 ** logarithm);
    const exponent = Math.floor(logarithm);
    return `${formatNumber(10 ** (logarithm - exponent), 6)}·10${toSuperscript(exponent)}`;
}
const writeComplex = ({ re, im }: Complex, digits = 6): string =>
    `${write(re, digits)} ${im < 0 ? '−' : '+'} ${write(Math.abs(im), digits)}i`;

/** „≈ “ vor Zahlen, von denen Ziffern fehlen; `isExact` heißt, dass schon die Rechnung genau war. */
const signFor = (values: readonly number[], isExact: boolean, digits = 6): string =>
    isExact && values.every((value) => Number(value.toPrecision(digits)) === value) ? '' : '≈ ';

/** Schranke mit drei Ziffern, nach außen gerundet: Bewiesen ist sie nur so. */
function writeBound(bound: number, side: 'lower' | 'upper'): string {
    const rounded = Number(bound.toPrecision(3));
    const isInside = side === 'lower' ? rounded > bound : rounded < bound;
    if (!isInside) return write(rounded, 3);
    const unit = powerOfTen(placeOf(bound) - 2);
    return write(side === 'lower' ? rounded - unit : rounded + unit, 3);
}

type Cycle = Extract<Fate, { type: 'periodic' }>;

const planeOf = ({ fractal }: PointReport): Plane => FRACTALS[fractal].plane;
const unknownIn = (plane: Plane): string => (plane === 'parameter' ? 'c' : 'z₀');
const unknownOf = (report: PointReport): string => unknownIn(planeOf(report));
const setOf = (report: PointReport): string =>
    planeOf(report) === 'parameter' ? 'Menge' : 'ausgefüllten Julia-Menge';

type Stability = 'attracting' | 'neutral' | 'repelling';

/**
 * Näher an 1 lässt sich |λ| aus Gleitkommazahlen nicht beurteilen. Zyklen, denen sich eine Bahn in
 * absehbarer Zeit nähert, liegen weit darunter.
 */
const NEUTRAL_TOLERANCE = 1e-9;

function stabilityOf(size: number): Stability {
    if (Math.abs(size - 1) < NEUTRAL_TOLERANCE) return 'neutral';
    return size < 1 ? 'attracting' : 'repelling';
}

function describeMultiplier(size: number, isExact: boolean): string {
    const stability = stabilityOf(size);
    if (stability === 'neutral') return '≈ 1, der Zyklus ist neutral';
    // So viele Stellen, dass neben „< 1“ und „> 1“ nicht selbst eine 1 steht.
    let digits = 6;
    while (write(size, digits) === '1') digits += 1;
    const written = `${signFor([size], isExact, digits)}${write(size, digits)}`;
    return stability === 'attracting'
        ? `${written} < 1, der Zyklus zieht an`
        : `${written} > 1, der Zyklus stößt ab`;
}

/** Bei neutralem Zyklus liegt c auf dem Rand seiner Menge, z₀ = 0 aber oft im Inneren der anderen. */
const boundedPlaceOf = (report: PointReport): string =>
    `in der ${setOf(report)}${unknownOf(report) === 'c' ? ', auf ihrem Rand' : ''}`;

/** Ergebnis in einem Satz, für die Zeile unter dem Bild */
export function summarize(report: PointReport): string {
    const { fate } = report;
    const name = unknownOf(report);
    switch (fate.type) {
        case 'escapes':
            return `${name} entkommt: |z${toSubscript(fate.provenAt)}| ≈ ${write(fate.modulus, 4)}`;
        case 'periodic':
            return `${name} liegt in der ${setOf(report)}, Periode ${fate.period}`;
        case 'open':
            return fate.isBounded === true
                ? `${name} liegt ${boundedPlaceOf(report)}`
                : `${name}: nach ${fate.steps} Schritten nicht entschieden`;
    }
}

/** Mit Sollbruchstelle: Nicht jeder Browser kennt die deutsche Silbentrennung. */
const CONNECTED = 'zusammen\u00ADhängend';

function describeJulia(fate: Fate, family: Family): string {
    // Der Satz gilt für Abbildungen mit genau einem kritischen Punkt, nicht für den Burning Ship.
    if (family === 'burningShip') return '–';
    if (fate.type === 'escapes') return 'zerfällt in Staub, 0 entkommt';
    return fate.type === 'periodic' || fate.isBounded === true
        ? `${CONNECTED}, 0 bleibt beschränkt`
        : `vermutlich ${CONNECTED}`;
}

function describeComponent({ nucleus, size }: Component): Fact[] {
    const extent = magnitude({ size });
    const decimals = Math.min(60, decimalsFor(extent) + 6);
    return [
        ['Zentrum', writePoint(nucleus, decimals)],
        ['Größe', `≈ ${write(extent, 2)} des Hauptkörpers`],
    ];
}

export function factsOf(report: PointReport, decimals: number): Fact[] {
    const { fate, critical, component, fractal, point, seed } = report;
    const { family, plane } = FRACTALS[fractal];
    const facts: Fact[] = [[unknownOf(report), writePoint(point, decimals)]];
    if (plane === 'dynamic') facts.push(['c', writePoint(seed, decimalsOf(seed))]);
    if (fate.type === 'escapes') {
        facts.push(
            ['Ergebnis', `nicht in der ${setOf(report)}`],
            ['Beweis', `|z${toSubscript(fate.provenAt)}| ≈ ${write(fate.modulus)} ist zu groß`],
        );
        if (fate.distance !== null) {
            const { from, to } = fate.distance;
            const range = from === null ? 'höchstens' : `zwischen ${writeBound(from, 'lower')} und`;
            facts.push(['Abstand zum Rand', `${range} ${writeBound(to, 'upper')}`]);
        }
        facts.push(['Potential', `≈ ${writePower(fate.logPotential)}`]);
    } else if (fate.type === 'periodic') {
        facts.push(['Ergebnis', `in der ${setOf(report)}`], ['Periode', String(fate.period)]);
        const preperiod = fate.preperiod ?? 0;
        if (preperiod > 0) facts.push(['Vorperiode', String(preperiod)]);
        if (fate.multiplier !== null) {
            const { re, im } = fate.multiplier;
            // Nur wenn sich die Bahn genau schließt, ist der Zyklus nicht bloß genähert.
            const isExact = fate.preperiod !== null;
            facts.push(
                ['Multiplikator λ', signFor([re, im], isExact) + writeComplex(fate.multiplier)],
                ['|λ|', describeMultiplier(Math.hypot(re, im), isExact)],
            );
        }
    } else if (fate.isBounded === true) {
        facts.push(['Ergebnis', boundedPlaceOf(report)]);
    } else facts.push(['Ergebnis', `nach ${fate.steps} Schritten nicht entschieden`]);
    const decisive = plane === 'parameter' ? fate : critical;
    if (decisive !== null) facts.push(['Julia-Menge', describeJulia(decisive, family)]);
    if (component !== null) facts.push(...describeComponent(component));
    return facts;
}

const Z = symbol('z');
const RULES: Readonly<Record<Family, Notation>> = {
    quadratic: superscript(Z, { type: 'number', text: '2' }),
    cubic: superscript(Z, { type: 'number', text: '3' }),
    quartic: superscript(Z, { type: 'number', text: '4' }),
    tricorn: row(text('konj(z)'), superscript(text(''), { type: 'number', text: '2' })),
    burningShip: row(
        text('(|Re z| − i·|Im z|)'),
        superscript(text(''), { type: 'number', text: '2' }),
    ),
};

/** Woran man erkennt, dass die Bahn beschränkt bleibt: Sie nähert sich einem Zyklus oder liegt darauf. */
function concludeCycle({ period, preperiod, multiplier }: Cycle, plane: Plane): string {
    if (preperiod === null) {
        return multiplier === null
            ? `Die Bahn nähert sich einem anziehenden Zyklus der Länge ${period} und bleibt damit für immer beschränkt.`
            : `Die Bahn nähert sich einem Zyklus der Länge ${period}. Seine Ableitung λ über einen Umlauf hat einen Betrag unter 1, er zieht also an, und die Bahn bleibt für immer beschränkt.`;
    }
    const steps = preperiod === 1 ? 'einem Schritt' : `${preperiod} Schritten`;
    const arrival =
        preperiod === 0
            ? `${unknownIn(plane)} liegt von Anfang an genau auf einem Zyklus der Länge ${period}`
            : `Nach ${steps} liegt die Bahn genau auf einem Zyklus der Länge ${period}`;
    const stay = `${arrival} und bleibt dort für immer.`;
    if (multiplier === null) return stay;
    const stability = stabilityOf(Math.hypot(multiplier.re, multiplier.im));
    if (stability === 'attracting') {
        return `${stay} Er zieht an: Auch die Bahnen benachbarter Punkte laufen auf ihn zu.`;
    }
    if (stability === 'neutral') {
        return `${stay} Er ist neutral, zieht also weder alle Nachbarpunkte an, noch stößt er alle ab.`;
    }
    const place =
        plane === 'parameter'
            ? 'Solche Misiurewicz-Punkte liegen auf dem Rand der Menge.'
            : 'Solche Punkte liegen in der Julia-Menge, dem Rand der ausgefüllten.';
    return `${stay} Er stößt ab: Schon die kleinste Änderung führt weg. ${place}`;
}

function conclude(fate: Fate, plane: Plane): string {
    if (fate.type === 'open') {
        return fate.isBounded === true
            ? 'c erfüllt die Gleichung für den Rand der Hauptkardioide oder des größten Kreises genau. Der Zyklus dort ist neutral, |λ| = 1: Die Bahn bleibt beschränkt, schließt sich aber nie.'
            : 'Weder entkommt die Bahn, noch schließt sie sich. So verhalten sich Punkte auf dem Rand, in Siegel-Scheiben und solche, die nur sehr langsam angezogen werden.';
    }
    if (fate.type === 'escapes') {
        return `|z${toSubscript(fate.provenAt)}| ist größer als 2 und als |c|. Von da an wächst die Bahn bei jedem Schritt, sie kehrt nie zurück.`;
    }
    return concludeCycle(fate, plane);
}

const FIRST_STEPS = 6;

/** Bahn und Begründung, Schritt für Schritt */
export function explainPoint(report: PointReport): HTMLElement {
    const { fractal, orbit, fate } = report;
    const { family, plane } = FRACTALS[fractal];
    const last = fate.type === 'escapes' ? fate.provenAt : FIRST_STEPS;
    const at = (index: number): Complex => ({
        re: orbit.points[2 * index] ?? 0,
        im: orbit.points[2 * index + 1] ?? 0,
    });
    const shown = Array.from({ length: Math.min(FIRST_STEPS, orbit.last) + 1 }, (_, n) => n);
    if (last > FIRST_STEPS) shown.push(last);
    const points = h(
        'dl',
        { class: 'fractal-orbit' },
        ...shown.flatMap((index) => [
            h('dt', {}, `z${toSubscript(index)}`),
            h('dd', {}, writeComplex(at(index))),
            h('dd', {}, write(Math.hypot(at(index).re, at(index).im), 4)),
        ]),
    );
    const rule = row(Z, operator(' ↦ '), RULES[family], operator(' + '), symbol('c'));
    return renderSteps([
        [
            plane === 'parameter' ? 'Vorschrift, Start bei z₀ = 0' : 'Vorschrift',
            renderFormula(rule),
        ],
        ['Bahn', points],
        ['Schluss', conclude(fate, plane)],
    ]);
}

const MAX_ORBIT_POINTS = 120;

/** Bahn als Linienzug, in den Koordinaten der z-Ebene mit nach oben zeigender Achse */
export function drawOrbit({ orbit, fate }: PointReport, span: number): SVGSVGElement {
    const half = span / 2;
    const points: string[] = [];
    for (let index = 0; index <= Math.min(orbit.last, MAX_ORBIT_POINTS); index += 1) {
        const [x = 0, y = 0] = [orbit.points[2 * index], orbit.points[2 * index + 1]];
        // Weit draußen zählt nur noch die Richtung.
        const scale = Math.min(1, (2 * span) / Math.max(1e-9, Math.hypot(x, y)));
        points.push(`${((x * scale) / span) * 200},${((-y * scale) / span) * 200}`);
    }
    const cycle = fate.type === 'periodic' ? fate.cycle : [];
    return svg(
        'svg',
        {
            class: 'fractal-path',
            viewBox: '-100 -100 200 200',
            role: 'img',
            'aria-label': 'Bahn des Punkts in der z-Ebene',
        },
        svg('polyline', { points: points.join(' ') }),
        ...cycle
            .filter(({ re, im }) => Math.abs(re) < half && Math.abs(im) < half)
            .map(({ re, im }) =>
                svg('circle', { cx: (re / span) * 200, cy: (-im / span) * 200, r: 3.4 }),
            ),
    );
}
