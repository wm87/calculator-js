import { computeRows } from '../core/fractal.ts';
import type { RenderResult, RenderTask } from './messages.ts';

addEventListener('message', ({ data }: MessageEvent<RenderTask>) => {
    const values = computeRows(data.scene, data.size, data.rowStart, data.rowEnd);
    const result: RenderResult = { job: data.job, rowStart: data.rowStart, values };
    postMessage(result, { transfer: [values.buffer] });
});
