import { isBrowserShortcut } from '../ui/dom.ts';
import { setAttributes, svg } from '../ui/svg.ts';

export interface UnitCircle {
    readonly element: SVGSVGElement;
    /**
     * Zeigt einen Winkel zwischen 0° und 360°; `description` liest ein Vorleseprogramm vor,
     * `solutions` sind weitere Winkel, die nur als Punkt erscheinen.
     */
    readonly show: (degrees: number, description: string, solutions: readonly number[]) => void;
}

interface Point {
    readonly x: number;
    readonly y: number;
}

const RADIUS = 100;
const MARGIN = 36;
/** Winkel mit besonders einfachen Funktionswerten */
const SPECIAL_ANGLES = [
    0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330,
] as const;
/** So nah an einem besonderen Winkel rastet der Zeiger beim Ziehen ein. */
const SNAP_DISTANCE = 1.6;
/** Längere Tangenten laufen samt dem Schenkel sichtbar aus dem Bild. */
const MAX_TANGENT = RADIUS + MARGIN + 4;
/** Grundlinie der Zahlen 1 und −1 unter der waagerechten Achse */
const TICK_Y = 13;
/** So nah an ihr überdeckt eine farbige Beschriftung die Zahl. */
const TICK_SPACE = 12;
const ARC_RADIUS = 27;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;
/** Punkt auf einem Kreis; im Bild zeigt die y-Achse nach unten. */
const pointAt = (degrees: number, radius: number): Point => ({
    x: radius * Math.cos(toRadians(degrees)),
    y: -radius * Math.sin(toRadians(degrees)),
});

const wrap = (degrees: number): number => ((degrees % 360) + 360) % 360;

function snap(degrees: number): number {
    const near = [...SPECIAL_ANGLES, 360].find(
        (special) => Math.abs(special - degrees) < SNAP_DISTANCE,
    );
    return wrap(near ?? Math.round(degrees));
}

/** Einheitskreis, dessen Zeiger sich mit Maus, Finger und Pfeiltasten drehen lässt. */
export function createUnitCircle(onChange: (degrees: number) => void): UnitCircle {
    const size = RADIUS + MARGIN;
    const line = (name: string): SVGLineElement => svg('line', { class: `circle-${name}` });
    const label = (name: string, content: string): SVGTextElement =>
        svg('text', { class: `circle-label is-${name}` }, content);

    const parts = {
        arc: svg('path', { class: 'circle-arc' }),
        radius: line('radius'),
        secant: line('secant'),
        sin: line('sin'),
        cos: line('cos'),
        tan: line('tan'),
        one: svg('text', { class: 'circle-tick', x: RADIUS + 7, y: TICK_Y }, '1'),
        minusOne: svg('text', { class: 'circle-tick', x: -RADIUS - 20, y: TICK_Y }, '−1'),
        sinLabel: label('sin', 'sin'),
        cosLabel: label('cos', 'cos'),
        tanLabel: label('tan', 'tan'),
    };
    const handle = svg(
        'g',
        {
            class: 'circle-handle',
            role: 'slider',
            tabindex: 0,
            'aria-label': 'Winkel im Einheitskreis',
            'aria-valuemin': 0,
            'aria-valuemax': 360,
        },
        // Auch im kleinsten Kreis, 7,2rem breit, ist diese Fläche noch 24 Bildpunkte groß.
        svg('circle', { class: 'circle-hit', r: 29 }),
        svg('circle', { class: 'circle-point', r: 7 }),
    );
    const element = svg(
        'svg',
        { class: 'unit-circle', viewBox: `${-size} ${-size} ${2 * size} ${2 * size}` },
        svg('line', { class: 'circle-axis', x1: -size, y1: 0, x2: size, y2: 0 }),
        svg('line', { class: 'circle-axis', x1: 0, y1: -size, x2: 0, y2: size }),
        svg('circle', { class: 'circle-outline', r: RADIUS }),
        ...SPECIAL_ANGLES.map((degrees) => {
            const { x, y } = pointAt(degrees, RADIUS);
            return svg('circle', { class: 'circle-mark', cx: x, cy: y, r: 2.4 });
        }),
        parts.one,
        parts.minusOne,
        parts.arc,
        parts.secant,
        parts.tan,
        parts.cos,
        parts.sin,
        parts.radius,
        parts.sinLabel,
        parts.cosLabel,
        parts.tanLabel,
        handle,
    );
    const solutionMarks = svg('g', {});
    handle.before(solutionMarks);
    let current = 0;

    const draw = (degrees: number): void => {
        const { x, y } = pointAt(degrees, RADIUS);
        const isLeft = x < 0;
        // Dicht vor der Tangente steht die Beschriftung innen, sonst überdeckte sie deren Namen.
        const isInside = x > 0.6 * RADIUS;
        const isBelow = y > 0;
        setAttributes(parts.radius, { x1: 0, y1: 0, x2: x, y2: y });
        setAttributes(parts.cos, { x1: 0, y1: 0, x2: x, y2: 0 });
        setAttributes(parts.sin, { x1: x, y1: 0, x2: x, y2: y });
        // Dicht über der Achse bleibt sie ganz darüber, damit bei 180° auch die −1 zu lesen ist.
        const sinY = isBelow ? y / 2 + 4 : Math.min(y / 2 + 4, -4);
        setAttributes(parts.sinLabel, {
            x: x + (isLeft || isInside ? -7 : 7),
            y: sinY,
            'text-anchor': isLeft || isInside ? 'end' : 'start',
        });
        const hidesMinusOne = x < -0.9 * RADIUS && Math.abs(sinY - TICK_Y) < TICK_SPACE;
        parts.minusOne.classList.toggle('is-hidden', hidesMinusOne);
        setAttributes(parts.cosLabel, { x: x / 2, y: isBelow ? -6 : 15, 'text-anchor': 'middle' });

        const tangent = Math.tan(toRadians(degrees)) * RADIUS;
        const hasTangent = Math.abs(x) > 1e-6;
        const height = Math.min(Math.max(-tangent, -MAX_TANGENT), MAX_TANGENT);
        // Die Tangente steht immer rechts bei x = 1; der Schenkel wird bis dorthin verlängert.
        setAttributes(parts.tan, { x1: RADIUS, y1: 0, x2: RADIUS, y2: hasTangent ? height : 0 });
        const reach = hasTangent && Math.abs(tangent) > 1e-6 ? height / -tangent : 1;
        setAttributes(parts.secant, {
            x1: isLeft ? x : 0,
            y1: isLeft ? y : 0,
            x2: hasTangent ? RADIUS * reach : 0,
            y2: hasTangent ? height : 0,
        });
        const tanY = height / 2 + (Math.abs(height) < 24 ? (height > 0 ? 26 : -14) : 4);
        setAttributes(parts.tanLabel, { x: RADIUS + 6, y: tanY, 'text-anchor': 'start' });
        for (const part of [parts.tan, parts.tanLabel]) {
            part.classList.toggle('is-hidden', !hasTangent);
        }
        const hidesOne = hasTangent && Math.abs(tanY - TICK_Y) < TICK_SPACE;
        parts.one.classList.toggle('is-hidden', hidesOne);
        const end = pointAt(degrees, ARC_RADIUS);
        const isLarge = degrees > 180 ? 1 : 0;
        parts.arc.setAttribute(
            'd',
            degrees === 0
                ? ''
                : `M${ARC_RADIUS} 0A${ARC_RADIUS} ${ARC_RADIUS} 0 ${isLarge} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`,
        );
        handle.setAttribute('transform', `translate(${x.toFixed(2)} ${y.toFixed(2)})`);
    };

    /** Mittelpunkt des Kreises im Fenster */
    const centerOf = (): Point => {
        const { left, top, width, height } = element.getBoundingClientRect();
        return { x: left + width / 2, y: top + height / 2 };
    };
    const degreesAt = ({ clientX, clientY }: MouseEvent, { x, y }: Point): number =>
        wrap((Math.atan2(y - clientY, clientX - x) * 180) / Math.PI);
    /**
     * Finger oder Maus, die den Zeiger gerade halten; ein zweiter Finger dreht nicht mit. Der
     * Mittelpunkt vom Anfang gilt bis zum Schluss: Braucht das Ergebnis eine zweite Zeile, rückt der
     * Kreis nach unten, und der Winkel spränge unter dem ruhenden Finger hin und her.
     */
    let drag: { readonly pointerId: number; readonly center: Point } | null = null;
    handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || drag !== null) return;
        drag = { pointerId: event.pointerId, center: centerOf() };
        handle.setPointerCapture(event.pointerId);
        event.preventDefault();
        handle.focus();
    });
    handle.addEventListener('pointermove', (event) => {
        if (event.pointerId === drag?.pointerId) onChange(snap(degreesAt(event, drag.center)));
    });
    // Öffnet sich das Kontextmenü, geht nur der Zugriff verloren; ein `pointerup` folgt nicht mehr.
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        handle.addEventListener(type, (event) => {
            if (event.pointerId === drag?.pointerId) drag = null;
        });
    }
    element.addEventListener('click', (event) => {
        if (!handle.contains(event.target as Node)) onChange(snap(degreesAt(event, centerOf())));
    });
    handle.addEventListener('keydown', (event) => {
        if (isBrowserShortcut(event)) return;
        const next = {
            ArrowRight: current + 1,
            ArrowUp: current + 1,
            ArrowLeft: current - 1,
            ArrowDown: current - 1,
            PageUp: current + 15,
            PageDown: current - 15,
            Home: 0,
            End: 359,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        onChange(wrap(Math.round(next)));
    });

    return {
        element,
        show: (degrees, description, solutions) => {
            current = wrap(degrees);
            draw(current);
            solutionMarks.replaceChildren(
                ...solutions.map((solution) => {
                    const { x, y } = pointAt(solution, RADIUS);
                    return svg('circle', { class: 'circle-solution', cx: x, cy: y, r: 6 });
                }),
            );
            setAttributes(handle, {
                'aria-valuenow': Math.round(current),
                'aria-valuetext': description,
            });
        },
    };
}
