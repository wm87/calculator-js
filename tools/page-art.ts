/**
 * Zeichnet das Hintergrundbild der Seite, je Theme eine SVG-Datei: Differentialquotient, Integral,
 * Richtungsfeld einer Differentialgleichung und die Höhenlinien der Mandelbrot-Menge. Alles ist
 * gerechnet, nichts gemalt. Aufruf: `npm run art`
 */
import { writeFileSync } from 'node:fs';

interface Palette {
    readonly line: string;
    readonly text: string;
    readonly accent: string;
    readonly second: string;
    readonly warm: string;
    /** Faktor für alle Deckkräfte; auf hellem Grund wirken Linien schwächer. */
    readonly strength: number;
}
type Point = readonly [x: number, y: number];

const WIDTH = 1920;
const HEIGHT = 1080;
const PALETTES: Readonly<Record<'dark' | 'light', Palette>> = {
    dark: {
        line: '#7fa3dc',
        text: '#a9c1e6',
        accent: '#5b9bff',
        second: '#46cfe0',
        warm: '#f7c548',
        strength: 1,
    },
    light: {
        line: '#54759f',
        text: '#3b5a86',
        accent: '#2563eb',
        second: '#0e8fa3',
        warm: '#b45309',
        strength: 1.15,
    },
};
const SERIF = "'Cambria Math','STIX Two Math','Latin Modern Math',Georgia,serif";
const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';

const fix = (value: number): string => String(Number(value.toFixed(1)));
const toPath = (points: readonly Point[]): string =>
    points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${fix(x)} ${fix(y)}`).join('');
const range = (count: number): number[] => Array.from({ length: count }, (_, index) => index);

// --- Richtungsfeld -------------------------------------------------------------------------------

/** Länge der Einheit auf beiden Achsen des Richtungsfelds */
const UNIT = { x: 170, y: 150 } as const;
/** Steigung von y′ = sin x · cos y; im Bild zeigt die y-Achse nach unten, daher das Minus. */
const slopeAt = (x: number, y: number): number =>
    -(UNIT.y / UNIT.x) * Math.sin(x / UNIT.x) * Math.cos(y / UNIT.y);

/** Flächen der übrigen Zeichnungen; dort tritt das Feld zurück. */
const QUIET_AREAS = [
    { x: 90, y: 90, width: 560, height: 400 },
    { x: 90, y: 580, width: 560, height: 390 },
    { x: 1210, y: 90, width: 670, height: 620 },
    { x: 1270, y: 780, width: 540, height: 200 },
] as const;

function fieldOpacity(x: number, y: number): number {
    const isQuiet = QUIET_AREAS.some(
        (area) => x > area.x && x < area.x + area.width && y > area.y && y < area.y + area.height,
    );
    return isQuiet ? 0.13 : 0.3;
}

function directionField({ line, strength }: Palette): string {
    const spacing = 40;
    const groups = new Map<number, string>();
    for (let y = spacing / 2; y < HEIGHT; y += spacing) {
        for (let x = spacing / 2; x < WIDTH; x += spacing) {
            const angle = Math.atan(slopeAt(x, y));
            const [dx, dy] = [7.5 * Math.cos(angle), 7.5 * Math.sin(angle)];
            const opacity = fieldOpacity(x, y);
            const dash = `M${fix(x - dx)} ${fix(y - dy)}l${fix(2 * dx)} ${fix(2 * dy)}`;
            groups.set(opacity, (groups.get(opacity) ?? '') + dash);
        }
    }
    return [...groups]
        .map(
            ([opacity, path]) =>
                `<path d="${path}" stroke="${line}" stroke-opacity="${fix2(opacity * strength)}"/>`,
        )
        .join('');
}

const fix2 = (value: number): string => String(Number(Math.min(value, 1).toFixed(2)));

/** Lösungskurve nach Runge und Kutta */
function solutionCurve(start: number): Point[] {
    const step = 12;
    const points: Point[] = [[0, start]];
    let y = start;
    for (let x = 0; x < WIDTH; x += step) {
        const k1 = slopeAt(x, y);
        const k2 = slopeAt(x + step / 2, y + (step / 2) * k1);
        const k3 = slopeAt(x + step / 2, y + (step / 2) * k2);
        const k4 = slopeAt(x + step, y + step * k3);
        y += (step / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
        points.push([x + step, y]);
    }
    return points;
}

// --- Mandelbrot-Menge ----------------------------------------------------------------------------

const MANDELBROT = { left: -2.35, top: -1.32, width: 3.1, height: 2.64 };
const GRID = { columns: 420, rows: 358 };
const FRAME = { x: 1200, y: 92, width: 690 };
const LEVELS = [2.7, 3.3, 4.1, 5.2, 6.8, 9.2, 13, 20, 36] as const;
const MAX_ITERATIONS = 90;

/** Geglättete Zahl der Schritte, bis z ↦ z² + c den Kreis mit Radius 32 verlässt */
function escapeTime(cx: number, cy: number): number {
    let [x, y] = [0, 0];
    for (let step = 0; step < MAX_ITERATIONS; step += 1) {
        const [xx, yy] = [x * x, y * y];
        if (xx + yy > 1024) return step + 1 - Math.log2(Math.log2(xx + yy) / 2);
        [x, y] = [xx - yy + cx, 2 * x * y + cy];
    }
    return MAX_ITERATIONS;
}

/** Höhenlinie nach dem Marching-Squares-Verfahren, zu Linienzügen verkettet */
function contour(field: readonly (readonly number[])[], level: number): Point[][] {
    const at = (column: number, row: number): number => field[row]?.[column] ?? 0;
    const segments = new Map<string, Point[]>();
    const key = ([x, y]: Point): string => `${x.toFixed(4)},${y.toFixed(4)}`;
    const connect = (a: Point, b: Point): void => {
        const [first, second] = [segments.get(key(a)), segments.get(key(b))];
        if (first !== undefined && first === second) {
            first.push(first[0] ?? a);
            segments.delete(key(a));
            segments.delete(key(b));
            finished.push(first);
            return;
        }
        const left = first === undefined ? [a] : orient(first, a, true);
        const right = second === undefined ? [b] : orient(second, b, false);
        const joined = [...left, ...right];
        segments.delete(key(a));
        segments.delete(key(b));
        const [start, end] = [joined[0], joined.at(-1)];
        if (start !== undefined) segments.set(key(start), joined);
        if (end !== undefined) segments.set(key(end), joined);
    };
    const orient = (points: Point[], joint: Point, isEnd: boolean): Point[] => {
        const last = points.at(-1);
        const endsAtJoint = last !== undefined && key(last) === key(joint);
        return endsAtJoint === isEnd ? points : points.toReversed();
    };
    const finished: Point[][] = [];

    for (const row of range(GRID.rows - 1)) {
        for (const column of range(GRID.columns - 1)) {
            const corners = [
                at(column, row),
                at(column + 1, row),
                at(column + 1, row + 1),
                at(column, row + 1),
            ] as const;
            const [a, b, c, d] = corners;
            const cross = (from: number, to: number): number => (level - from) / (to - from);
            const edges: Point[] = [];
            if (a < level !== b < level) edges.push([column + cross(a, b), row]);
            if (b < level !== c < level) edges.push([column + 1, row + cross(b, c)]);
            if (c < level !== d < level) edges.push([column + 1 - cross(c, d), row + 1]);
            if (d < level !== a < level) edges.push([column, row + 1 - cross(d, a)]);
            const [first, second, third, fourth] = edges;
            if (first !== undefined && second !== undefined) connect(first, second);
            if (third !== undefined && fourth !== undefined) connect(third, fourth);
        }
    }
    return [...finished, ...new Set(segments.values())];
}

/** Lässt Punkte weg, die weniger als `tolerance` von der Verbindungslinie abweichen. */
function simplifyLine(points: readonly Point[], tolerance: number): Point[] {
    const [first, last] = [points[0], points.at(-1)];
    if (first === undefined || last === undefined || points.length < 3) return [...points];
    const [dx, dy] = [last[0] - first[0], last[1] - first[1]];
    const length = Math.hypot(dx, dy);
    let [farthest, distance] = [0, 0];
    points.forEach(([x, y], index) => {
        const offset =
            length === 0
                ? Math.hypot(x - first[0], y - first[1])
                : Math.abs(dy * (x - first[0]) - dx * (y - first[1])) / length;
        if (offset > distance) [farthest, distance] = [index, offset];
    });
    if (distance <= tolerance) return [first, last];
    return [
        ...simplifyLine(points.slice(0, farthest + 1), tolerance).slice(0, -1),
        ...simplifyLine(points.slice(farthest), tolerance),
    ];
}

function mandelbrot({ accent, second, strength }: Palette): string {
    const field = range(GRID.rows).map((row) =>
        range(GRID.columns).map((column) =>
            escapeTime(
                MANDELBROT.left + (MANDELBROT.width * column) / (GRID.columns - 1),
                MANDELBROT.top + (MANDELBROT.height * row) / (GRID.rows - 1),
            ),
        ),
    );
    const scale = FRAME.width / (GRID.columns - 1);
    const place = ([x, y]: Point): Point => [FRAME.x + x * scale, FRAME.y + y * scale];
    const isOnFrame = ([x, y]: Point): boolean =>
        x <= 0 || y <= 0 || x >= GRID.columns - 1 || y >= GRID.rows - 1;
    return LEVELS.map((level, index) => {
        const share = index / (LEVELS.length - 1);
        const path = contour(field, level)
            // Linien, die am Rand des Rechengitters enden, sähen abgeschnitten aus.
            .filter((line) => !line.some(isOnFrame))
            .map((line) => simplifyLine(line.map(place), 0.36))
            .filter((line) => line.length > 4)
            .map(toPath)
            .join('');
        const opacity = fix2((0.16 + 0.5 * share ** 1.3) * strength);
        const color = index % 3 === 2 ? second : accent;
        const body = share === 1 ? ` fill="${accent}" fill-opacity="${fix2(0.07 * strength)}"` : '';
        return `<path d="${path}"${body} stroke="${color}" stroke-opacity="${opacity}" stroke-width="${fix2(0.7 + 0.5 * share)}"/>`;
    }).join('');
}

// --- Ableitung und Integral ----------------------------------------------------------------------

const label = (x: number, y: number, content: string, size: number, options = ''): string =>
    `<text x="${x}" y="${y}" font-size="${size}"${options}>${content}</text>`;
const italic = (content: string): string => `<tspan font-style="italic">${content}</tspan>`;

/** Sekanten, die sich der Tangente nähern: der Grenzübergang als Bild */
function derivative({ line, text, accent, warm, strength }: Palette): string {
    const origin: Point = [130, 420];
    const f = (x: number): number => 26 + 0.00122 * x * x;
    const slope = (x: number): number => (f(x + 0.01) - f(x - 0.01)) / 0.02;
    const place = (x: number, y: number): Point => [origin[0] + x, origin[1] - y];
    const curve = range(90).map((index) => place(index * 5, f(index * 5)));
    const at = 300;
    const straight = (m: number, from: number, to: number): string =>
        toPath([place(at + from, f(at) + m * from), place(at + to, f(at) + m * to)]);
    const secants = [-262, -186, -108]
        .map((h, index) => {
            const m = (f(at + h) - f(at)) / h;
            const [x, y] = place(at + h, f(at + h));
            return `<path d="${straight(m, h - 34, 120)}" stroke="${line}" stroke-opacity="${fix2((0.26 + 0.1 * index) * strength)}" stroke-dasharray="3 5"/><circle cx="${fix(x)}" cy="${fix(y)}" r="2.6" fill="${line}" fill-opacity="${fix2(0.6 * strength)}"/>`;
        })
        .join('');
    const m = slope(at);
    const [px, py] = place(at, f(at));
    const [qx, qy] = place(at + 96, f(at) + 96 * m);
    return `<g stroke-width="1.1"><path d="M${origin[0]} ${origin[1]}h516m-7-4 7 4-7 4M${origin[0]} ${origin[1]}V146m-4 7 4-7 4 7" stroke="${line}" stroke-opacity="${fix2(0.5 * strength)}"/>
<path d="${toPath(curve)}" stroke="${accent}" stroke-opacity="${fix2(0.85 * strength)}" stroke-width="2"/>
${secants}
<path d="${straight(m, -176, 150)}" stroke="${warm}" stroke-opacity="${fix2(0.8 * strength)}" stroke-width="1.6"/>
<path d="M${fix(px)} ${fix(py)}H${fix(qx)}V${fix(qy)}" stroke="${warm}" stroke-opacity="${fix2(0.62 * strength)}"/>
<circle cx="${fix(px)}" cy="${fix(py)}" r="4.5" fill="${warm}" fill-opacity="${fix2(0.9 * strength)}"/></g>
<g fill="${text}" fill-opacity="${fix2(0.82 * strength)}" font-family="${SERIF}">
${label(Number(fix((px + qx) / 2 - 6)), Number(fix(py + 19)), italic('dx'), 16)}
${label(Number(fix(qx + 8)), Number(fix((py + qy) / 2 + 5)), italic('dy'), 16)}
${label(118, 118, `${italic('f')} ′(${italic('x')}) =`, 25)}
${label(219, 118, 'lim', 25)}
${label(216, 135, `${italic('h')} → 0`, 12)}
${label(270, 105, `${italic('f')} (${italic('x')} + ${italic('h')}) − ${italic('f')} (${italic('x')})`, 20)}
${label(331, 132, italic('h'), 20)}</g>
<path d="M268 113h138" stroke="${text}" stroke-opacity="${fix2(0.75 * strength)}" stroke-width="1.2"/>`;
}

/** Name in Mikroschrift: Aus der Ferne ist es die Glockenkurve selbst. */
const MICROPRINT = 'MATTHIAS W. · ';

function integral({ line, text, accent, second, strength }: Palette): string {
    const base = 900;
    const [left, right] = [118, 632];
    const center = (left + right) / 2;
    const bell = (x: number): number => 216 * Math.exp(-(((x - center) / 105) ** 2));
    const curve = range(129).map((index): Point => {
        const x = left + ((right - left) * index) / 128;
        return [x, base - bell(x)];
    });
    const width = 21;
    const bars = range(15)
        .map((index) => {
            const x = center + (index - 7.5) * width;
            const height = bell(x + width / 2);
            return `<rect x="${fix(x)}" y="${fix(base - height)}" width="${width}" height="${fix(height)}"/>`;
        })
        .join('');
    return `<path d="${toPath(curve)}V${base}H${left}Z" fill="url(#area)"/>
<g fill="${second}" fill-opacity="${fix2(0.07 * strength)}" stroke="${second}" stroke-opacity="${fix2(0.34 * strength)}" stroke-width=".9">${bars}</g>
<path d="M92 ${base}h576m-7-4 7 4-7 4" stroke="${line}" stroke-opacity="${fix2(0.5 * strength)}"/>
<path id="bell" d="${toPath(curve.map(([x, y]): Point => [x, y - 2]))}"/>
<text font-family="${MONO}" font-size="7.6" font-weight="700" letter-spacing="1.62" fill="${accent}" fill-opacity="${fix2(0.82 * strength)}"><textPath href="#bell">${MICROPRINT.repeat(9).trimEnd()}</textPath></text>
<g fill="${text}" fill-opacity="${fix2(0.82 * strength)}" font-family="${SERIF}">
${label(116, 702, '∫', 58)}
${label(150, 664, '∞', 15)}
${label(136, 722, '−∞', 15)}
${label(168, 697, italic('e'), 27)}
${label(182, 683, `−${italic('x')}²`, 16)}
${label(212, 697, `d${italic('x')} = √π`, 27)}</g>`;
}

// --- Kleine Beschriftungen -----------------------------------------------------------------------

/** Dieselbe Signatur noch einmal für alle, die Hexadezimal lesen. */
function hexDump({ line, text, second, strength }: Palette): string {
    const codes = Array.from('Matthias W.', (character) => character.codePointAt(0) ?? 0);
    const [x, y, step] = [1300, 850, 44];
    const cells = codes.map((code, index) => {
        const left = x + index * step;
        const bits = code.toString(2).padStart(8, '0');
        const dots = Array.from(bits, (bit, position) => {
            const [cx, cy] = [left + 6 + (position % 4) * 8, y + 22 + Math.floor(position / 4) * 9];
            return bit === '1'
                ? `<circle cx="${cx}" cy="${cy}" r="2.6" fill="${second}" fill-opacity="${fix2(0.8 * strength)}"/>`
                : `<circle cx="${cx}" cy="${cy}" r="2.2" fill="none" stroke="${line}" stroke-opacity="${fix2(0.5 * strength)}"/>`;
        }).join('');
        return `${label(left, y, code.toString(16).toUpperCase(), 19)}${dots}`;
    });
    return `<g font-family="${MONO}" fill="${text}" fill-opacity="${fix2(0.72 * strength)}">${label(x, y - 32, 'UTF-8 / 88 BIT', 11, ' letter-spacing="1.4"')}${cells.join('')}</g>
<path d="M${x} ${y - 22}h${codes.length * step - 12}M${x} ${y + 46}h${codes.length * step - 12}" stroke="${line}" stroke-opacity="${fix2(0.4 * strength)}"/>`;
}

function captions({ text, strength }: Palette): string {
    const small = ' letter-spacing="1.3"';
    return `<g fill="${text}" font-family="${SERIF}" fill-opacity="${fix2(0.8 * strength)}">
${label(1262, 128, `${italic('z')} ↦ ${italic('z')}² + ${italic('c')}`, 25)}
${label(842, 60, `${italic('y')} ′ = sin ${italic('x')} · cos ${italic('y')}`, 20)}</g>
<g fill="${text}" font-family="${MONO}" fill-opacity="${fix2(0.55 * strength)}">
${label(1262, 150, 'c ∈ M  ⇔  |zₙ| ≤ 2 für alle n', 11, small)}
${label(118, 446, 'DIFFERENTIALQUOTIENT', 11, small)}
${label(118, 926, 'INTEGRAL', 11, small)}
${label(1262, 706, 'HÖHENLINIEN DER FLUCHTZEIT', 11, small)}</g>`;
}

function draw(palette: Palette): string {
    const { line, accent, second, strength } = palette;
    const solutions = [120, 330, 545, 760, 985]
        .map(
            (start, index) =>
                `<path d="${toPath(solutionCurve(start))}" stroke="${index % 2 === 0 ? accent : second}" stroke-opacity="${fix2(0.24 * strength)}" stroke-width="1.4"/>`,
        )
        .join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" fill="none">
<defs>
<pattern id="grid" width="160" height="160" patternUnits="userSpaceOnUse"><path d="M160 0H0V160" stroke="${line}" stroke-opacity="${fix2(0.14 * strength)}"/></pattern>
<linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${accent}" stop-opacity="${fix2(0.3 * strength)}"/><stop offset="1" stop-color="${accent}" stop-opacity=".03"/></linearGradient>
</defs>
<path d="M0 0h${WIDTH}v${HEIGHT}H0z" fill="url(#grid)"/>
${directionField(palette)}
${solutions}
${mandelbrot(palette)}
${derivative(palette)}
${integral(palette)}
${hexDump(palette)}
${captions(palette)}
</svg>
`;
}

for (const [theme, palette] of Object.entries(PALETTES)) {
    const target = new URL(`../src/assets/page-art-${theme}.svg`, import.meta.url);
    writeFileSync(target, draw(palette));
}
