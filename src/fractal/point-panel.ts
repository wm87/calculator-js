import type { Notation } from '../core/calculus/notation.ts';
import { operator, row, superscript, symbol, text } from '../core/calculus/notation.ts';
import { toSuperscript } from '../core/exact/decimal.ts';
import { formatFixed } from '../core/fractal/fixed.ts';
import { FRACTALS, type Complex, type Family } from '../core/fractal/kinds.ts';
import { magnitude, type Component } from '../core/fractal/nucleus.ts';
import type { Fate, PointReport } from '../core/fractal/point.ts';
import { decimalsFor, writePoint } from '../core/fractal/region.ts';
import { formatNumber } from '../core/number-format.ts';
import { h } from '../ui/dom.ts';
import { renderFormula } from '../ui/mathml.ts';
import { svg } from '../ui/svg.ts';

export type Fact = readonly [label: string, value: string];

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
const writeComplex = ({ re, im }: Complex, digits = 6): string =>
    `${write(re, digits)} ${im < 0 ? '−' : '+'} ${write(Math.abs(im), digits)}i`;

const unknownOf = (report: PointReport): string =>
    FRACTALS[report.fractal].plane === 'parameter' ? 'c' : 'z₀';
const setOf = (report: PointReport): string =>
    FRACTALS[report.fractal].plane === 'parameter' ? 'Menge' : 'ausgefüllten Julia-Menge';

/** Ergebnis in einem Satz, für die Zeile unter dem Bild */
export function summarize(report: PointReport): string {
    const { fate } = report;
    const name = unknownOf(report);
    switch (fate.type) {
        case 'escapes':
            return `${name} entkommt: |z${toSubscript(fate.provenAt)}| = ${write(fate.modulus, 4)}`;
        case 'periodic':
            return `${name} liegt in der ${setOf(report)}, Periode ${fate.period}`;
        case 'open':
            return `${name}: nach ${fate.steps} Schritten nicht entschieden`;
    }
}

function describeJulia(fate: Fate, family: Family): string {
    // Der Satz gilt für Abbildungen mit genau einem kritischen Punkt, nicht für den Burning Ship.
    if (family === 'burningShip') return '–';
    if (fate.type === 'escapes') return 'zerfällt in Staub, 0 entkommt';
    return fate.type === 'periodic'
        ? 'zusammenhängend, 0 bleibt beschränkt'
        : 'vermutlich zusammenhängend';
}

function describeComponent({ nucleus, period, size }: Component): Fact[] {
    const extent = magnitude({ nucleus, period, size });
    const decimals = Math.min(60, decimalsFor(extent) + 6);
    return [
        ['Zentrum', writePoint(nucleus, decimals)],
        ['Größe', `${write(extent, 4)} der ganzen Menge`],
    ];
}

export function factsOf(report: PointReport, decimals: number): Fact[] {
    const { fate, critical, component, fractal, point } = report;
    const { family, plane } = FRACTALS[fractal];
    const facts: Fact[] = [[unknownOf(report), writePoint(point, decimals)]];
    if (fate.type === 'escapes') {
        const { from, to } = fate.distance ?? { from: 0, to: 0 };
        facts.push(
            ['Ergebnis', `nicht in der ${setOf(report)}`],
            ['Beweis', `|z${toSubscript(fate.provenAt)}| = ${write(fate.modulus)} ist zu groß`],
        );
        if (fate.distance !== null) {
            facts.push(['Abstand zum Rand', `zwischen ${write(from, 3)} und ${write(to, 3)}`]);
        }
        facts.push(['Potential', write(fate.potential)]);
    } else if (fate.type === 'periodic') {
        facts.push(['Ergebnis', `in der ${setOf(report)}`], ['Periode', String(fate.period)]);
        if (fate.preperiod > 0) facts.push(['Vorperiode', String(fate.preperiod)]);
        if (fate.multiplier !== null) {
            const size = Math.hypot(fate.multiplier.re, fate.multiplier.im);
            facts.push(
                ['Multiplikator λ', writeComplex(fate.multiplier)],
                [
                    '|λ|',
                    size < 1
                        ? `${write(size)} < 1, der Zyklus zieht an`
                        : `${write(size)} > 1, der Zyklus stößt ab`,
                ],
            );
        }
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

function conclude(fate: Fate): string {
    if (fate.type === 'open') {
        return 'Weder entkommt die Bahn, noch schließt sie sich. So verhalten sich Punkte auf dem Rand und in Siegel-Scheiben.';
    }
    if (fate.type === 'escapes') {
        return `|z${toSubscript(fate.provenAt)}| ist größer als 2 und als |c|. Von da an wächst die Bahn bei jedem Schritt, sie kehrt nie zurück.`;
    }
    const { period, preperiod, multiplier } = fate;
    if (preperiod > 0) {
        return `Nach ${preperiod} Schritten liegt die Bahn genau auf einem Zyklus der Länge ${period} und bleibt dort für immer. Er stößt ab: Schon die kleinste Änderung führt weg. Solche Misiurewicz-Punkte liegen auf dem Rand der Menge.`;
    }
    return multiplier === null
        ? 'Die Bahn wiederholt sich und bleibt damit für immer beschränkt.'
        : `Die Bahn nähert sich einem Zyklus der Länge ${period}. Seine Ableitung λ über einen Umlauf hat einen Betrag unter 1, er zieht also an, und die Bahn bleibt für immer beschränkt.`;
}

const FIRST_STEPS = 6;

/** Bahn und Begründung, Schritt für Schritt */
export function renderSteps(report: PointReport): HTMLElement {
    const { fractal, orbit, fate } = report;
    const { family, plane } = FRACTALS[fractal];
    const last = fate.type === 'escapes' ? fate.provenAt : FIRST_STEPS;
    const at = (index: number): Complex => ({
        re: orbit.points[2 * index] ?? 0,
        im: orbit.points[2 * index + 1] ?? 0,
    });
    const shown = Array.from({ length: Math.min(FIRST_STEPS, orbit.last) + 1 }, (_, n) => n);
    if (last > FIRST_STEPS) shown.push(last);
    return h(
        'ol',
        { class: 'report-steps' },
        h(
            'li',
            {},
            h('p', {}, plane === 'parameter' ? 'Vorschrift, Start bei z₀ = 0' : 'Vorschrift'),
            renderFormula(row(Z, operator(' ↦ '), RULES[family], operator(' + '), symbol('c'))),
        ),
        h(
            'li',
            {},
            h('p', {}, 'Bahn'),
            h(
                'dl',
                { class: 'fractal-orbit' },
                ...shown.flatMap((index) => [
                    h('dt', {}, `z${toSubscript(index)}`),
                    h('dd', {}, writeComplex(at(index))),
                    h('dd', {}, write(Math.hypot(at(index).re, at(index).im), 4)),
                ]),
            ),
        ),
        h('li', {}, h('p', {}, 'Schluss'), conclude(fate)),
    );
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

/** Dezimalzahl ohne Rundung, für die Eingabefelder */
export const toInput = (value: bigint, decimals: number): string =>
    formatFixed(value, decimals).replace('-', '−');
