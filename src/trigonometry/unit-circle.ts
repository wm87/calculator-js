import { setAttributes, svg } from '../ui/svg.ts';

export interface UnitCircle {
    readonly element: SVGSVGElement;
    /**
     * Zeigt einen Winkel zwischen 0° und 360°; `description` liest ein Vorleseprogramm vor,
     * `solutions` sind weitere Winkel, die nur als Punkt erscheinen.
     */
    readonly show: (degrees: number, description: string, solutions: readonly number[]) => void;
}

const RADIUS = 100;
const MARGIN = 36;
/** Winkel mit besonders einfachen Funktionswerten */
const SPECIAL_ANGLES = [
    0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330,
] as const;
/** So nah an einem besonderen Winkel rastet der Zeiger beim Ziehen ein. */
const SNAP_DISTANCE = 1.6;
const MAX_TANGENT = RADIUS + MARGIN - 6;
const ARC_RADIUS = 27;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;
/** Punkt auf einem Kreis; im Bild zeigt die y-Achse nach unten. */
const pointAt = (degrees: number, radius: number): { readonly x: number; readonly y: number } => ({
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
        svg('circle', { class: 'circle-hit', r: 21 }),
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
        ...[
            ['1', RADIUS + 7, 13],
            ['−1', -RADIUS - 20, 13],
        ].map(([content = '', x = 0, y = 0]) =>
            svg('text', { class: 'circle-tick', x, y }, String(content)),
        ),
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
        setAttributes(parts.sinLabel, {
            x: x + (isLeft || isInside ? -7 : 7),
            y: y / 2 + 4,
            'text-anchor': isLeft || isInside ? 'end' : 'start',
        });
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
        setAttributes(parts.tanLabel, {
            x: RADIUS + 6,
            y: height / 2 + (Math.abs(height) < 24 ? (height > 0 ? 24 : -14) : 4),
            'text-anchor': 'start',
        });
        parts.tanLabel.classList.toggle('is-hidden', !hasTangent);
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

    const degreesAt = ({ clientX, clientY }: MouseEvent): number => {
        const { left, top, width, height } = element.getBoundingClientRect();
        const [x, y] = [clientX - left - width / 2, clientY - top - height / 2];
        return wrap((Math.atan2(-y, x) * 180) / Math.PI);
    };
    let isDragging = false;
    handle.addEventListener('pointerdown', (event) => {
        isDragging = true;
        handle.setPointerCapture(event.pointerId);
        event.preventDefault();
        handle.focus();
    });
    handle.addEventListener('pointermove', (event) => {
        if (isDragging) onChange(snap(degreesAt(event)));
    });
    for (const type of ['pointerup', 'pointercancel'] as const) {
        handle.addEventListener(type, () => {
            isDragging = false;
        });
    }
    element.addEventListener('click', (event) => {
        if (!handle.contains(event.target as Node)) onChange(snap(degreesAt(event)));
    });
    handle.addEventListener('keydown', (event) => {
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
