import { writePixels } from '../core/fractal/palette.ts';
import type { Size } from '../core/fractal/region.ts';
import { shade, type ShadeOptions } from '../core/fractal/shading.ts';

/** So viele Bildpunkte färbt eine Aufgabe; das dauert auch auf Telefonen nur Millisekunden. */
const BAND_PIXELS = 2 ** 15;

/** Farbsummen eines Bildes, drei Werte je Bildpunkt, und die Zahl der eingerechneten Durchgänge */
export interface Exposure {
    readonly light: Float32Array;
    samples: number;
}

export const createExposure = ({ width, height }: Size): Exposure => ({
    light: new Float32Array(3 * width * height),
    samples: 0,
});

function toImage(light: Float32Array, samples: number, size: Size): ImageData {
    const image = new ImageData(size.width, size.height);
    writePixels(light, samples, new Uint32Array(image.data.buffer));
    return image;
}

/** Eine Fläche ohne Nachbarn, etwa eine Kachel, die sofort zu sehen sein soll */
export function shadeAlone(values: Float64Array, size: Size, options: ShadeOptions): ImageData {
    const light = new Float32Array(3 * values.length);
    shade(values, size, options, light);
    return toImage(light, 1, size);
}

/**
 * Lässt Eingaben und Bildaufbau an die Reihe. Anders als ein Zeitgeber wird eine Nachricht weder
 * verzögert noch in verborgenen Tabs gedrosselt.
 */
const pause = (): Promise<void> =>
    new Promise((resolve) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
            port1.close();
            resolve();
        };
        port2.postMessage(null);
    });

/** Rechnet Zeilen ein; für den Gradienten am Rand braucht ein Streifen seine Nachbarzeilen. */
function exposeRows(
    { light }: Exposure,
    values: Float64Array,
    { width, height }: Size,
    options: ShadeOptions,
    top: number,
    bottom: number,
): void {
    const [first, last] = [Math.max(0, top - 1), Math.min(height, bottom + 1)];
    const part = values.subarray(first * width, last * width);
    const strip = new Float32Array(3 * part.length);
    shade(part, { width, height: last - first }, options, strip);
    const [from, to] = [3 * top * width, 3 * bottom * width];
    const offset = 3 * first * width;
    for (let index = from; index < to; index += 1) {
        light[index] = (light[index] ?? 0) + (strip[index - offset] ?? 0);
    }
}

/**
 * Rechnet einen Durchgang in kurzen Aufgaben ein, damit die Seite bedienbar bleibt. Gibt `false`
 * zurück, wenn `isWanted` unterwegs entfällt.
 */
export async function expose(
    exposure: Exposure,
    values: Float64Array,
    size: Size,
    options: ShadeOptions,
    isWanted: () => boolean,
    onPaint: ((image: ImageData, y: number) => void) | null,
): Promise<boolean> {
    const { width, height } = size;
    const rows = Math.max(1, Math.floor(BAND_PIXELS / width));
    exposure.samples += 1;
    for (let top = 0; top < height; top += rows) {
        await pause();
        if (!isWanted()) return false;
        const bottom = Math.min(height, top + rows);
        exposeRows(exposure, values, size, options, top, bottom);
        if (onPaint === null) continue;
        const light = exposure.light.subarray(3 * top * width, 3 * bottom * width);
        onPaint(toImage(light, exposure.samples, { width, height: bottom - top }), top);
    }
    return true;
}
