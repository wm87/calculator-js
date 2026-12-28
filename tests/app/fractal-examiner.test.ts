import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toFixed } from '../../src/core/fractal/fixed.ts';
import type { FixedPoint } from '../../src/core/fractal/reference.ts';
import { roundPoint } from '../../src/core/fractal/region.ts';
import { createExaminer, type Examiner } from '../../src/fractal/examiner.ts';
import { PictureState } from '../../src/fractal/picture-state.ts';
import type { WorkerPool } from '../../src/fractal/worker-pool.ts';

const at = (re: number, im: number): FixedPoint =>
    roundPoint({ re: toFixed(re), im: toFixed(im) }, 1);
const [FIRST, SECOND, THIRD] = [at(0.1, 0.1), at(-0.5, 0.3), at(-0.12, 0.74)];

/** Aufträge an den Worker; für die Marke zählt nur, welcher Punkt mit welcher Konstante drankommt. */
const run = vi.fn<(type: string, input: { point: FixedPoint; seed: FixedPoint }) => void>();
const pool = { open: () => ({ run, cancel: vi.fn(), fail: vi.fn() }) } as unknown as WorkerPool;

let state: PictureState;
let examiner: Examiner;
const marked = (): FixedPoint | undefined => examiner.mark()?.point;

beforeEach(() => {
    run.mockClear();
    state = new PictureState();
    examiner = createExaminer(state, pool, {
        pixel: () => 1e-3,
        message: () => '',
        showMessage: vi.fn(),
        onChange: vi.fn(),
    });
});

/** Tippt und wartet, bis kein Doppelklick mehr daraus werden kann. */
const tap = (point: FixedPoint): void => {
    examiner.prepareTap(point)();
};

describe('Ein Tippen, das noch wartet,', () => {
    it('gilt weiter, wenn inzwischen eine neue Konstante kommt', () => {
        state.fractal = 'julia';
        tap(FIRST);
        const perform = examiner.prepareTap(SECOND);
        state.seed = THIRD;
        examiner.repeat();
        perform();
        expect(marked()).toEqual(SECOND);
        expect(run.mock.lastCall?.[1]).toMatchObject({ point: SECOND, seed: THIRD });
    });

    it.each([
        [
            'eine andere Wahl',
            () => {
                examiner.examineShown(THIRD);
            },
            THIRD,
        ],
        [
            'das Löschen der Marke',
            () => {
                examiner.unmark();
            },
            undefined,
        ],
    ])('ist durch %s erledigt', (_, choose, expected) => {
        tap(FIRST);
        const perform = examiner.prepareTap(SECOND);
        choose();
        perform();
        expect(marked()).toEqual(expected);
        // Auch ein langsamer Doppelklick holt danach keine ältere Marke zurück.
        examiner.undoTap();
        expect(marked()).toEqual(expected);
    });
});

it('Ein langsamer Doppelklick stellt die vorige Marke wieder her', () => {
    tap(FIRST);
    tap(SECOND);
    examiner.undoTap();
    expect(marked()).toEqual(FIRST);
});
