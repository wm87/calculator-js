import type { ChartOptions, Plugin } from 'chart.js';
import type { Viewport } from '../core/curve/sampling.ts';
import type { BaseChart } from './datasets.ts';
import { describePoint } from './ticks.ts';

type TooltipSettings = NonNullable<ChartOptions<'line' | 'scatter'>['plugins']>['tooltip'];

interface PlotTooltip {
    readonly options: NonNullable<TooltipSettings>;
    readonly plugin: Plugin<'line' | 'scatter'>;
    /** Schließt die Sprechblase, bis sich der Zeiger wieder rührt; das neue Bild zeichnet der Aufrufer. */
    readonly close: (chart: BaseChart) => void;
    /** Schließt sie mit Escape und nach jeder Berührung, bis `signal` das beendet. */
    readonly listen: (chart: BaseChart, canvas: HTMLCanvasElement, signal: AbortSignal) => void;
}

/** Sprechblase mit dem Kurvenpunkt am Zeiger. Sie verdeckt den Graphen und muss sich schließen lassen. */
export function createTooltip(viewOf: () => Viewport): PlotTooltip {
    let isClosed = false;
    /** Der letzte Zeiger war ein Finger, und ob er noch aufliegt */
    let [isTouch, isTouching] = [false, false];

    const close = (chart: BaseChart): void => {
        isClosed = true;
        chart.setActiveElements([]);
        chart.tooltip?.setActiveElements([], { x: 0, y: 0 });
    };
    return {
        options: {
            boxPadding: 4,
            callbacks: {
                title: () => '',
                label: ({ dataset, parsed: { x, y } }) =>
                    `${dataset.label?.split('(x)')[0] ?? ''} ${describePoint(x ?? NaN, y ?? NaN, viewOf())}`,
            },
        },
        plugin: {
            id: 'closeTooltip',
            beforeEvent: (_, { replay }) => {
                // Bei jedem neuen Bild wiederholt Chart.js das letzte Ereignis und öffnete sie so.
                if (replay) return !isClosed;
                // Nach dem Abheben kommen noch aufgeschobene Berührungen und Mausereignisse
                // derselben Stelle an.
                if (isTouch && !isTouching) return false;
                isClosed = false;
                return true;
            },
        },
        close,
        listen: (chart, canvas, signal) => {
            const closeNow = (): void => {
                close(chart);
                chart.draw();
            };
            for (const type of ['pointerdown', 'pointermove'] as const) {
                canvas.addEventListener(
                    type,
                    ({ pointerType }) => {
                        isTouch = pointerType === 'touch';
                    },
                    { signal },
                );
            }
            for (const type of ['touchstart', 'touchend', 'touchcancel'] as const) {
                const note = ({ touches }: TouchEvent): void => {
                    isTouching = touches.length > 0;
                    if (type !== 'touchstart') closeNow();
                };
                canvas.addEventListener(type, note, { signal, passive: true });
            }
            // Der Zeiger kann über dem Graphen stehen, während der Fokus woanders liegt.
            document.addEventListener(
                'keydown',
                ({ key }) => {
                    if (key === 'Escape' && (chart.tooltip?.opacity ?? 0) > 0) closeNow();
                },
                { signal },
            );
        },
    };
}
