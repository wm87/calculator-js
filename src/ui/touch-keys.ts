interface Press {
    readonly key: HTMLButtonElement;
    readonly row: HTMLElement;
    /** Lage der Taste und Stand der Seite bei der Berührung */
    readonly box: DOMRect;
    readonly origin: readonly number[];
    isEntered: boolean;
}

/**
 * Stand der Seite unter dem Finger: Beim Scrollen wandert die Reihe, auf einer vergrößerten Seite
 * dagegen nur der sichtbare Ausschnitt. Dessen Breite ändert sich beim Auf- und Zuziehen.
 */
function measurePage(row: HTMLElement): readonly number[] {
    const { left, top } = row.getBoundingClientRect();
    const view = window.visualViewport;
    return [left, top, view?.offsetLeft ?? 0, view?.offsetTop ?? 0, view?.width ?? 0];
}

function createPress(target: EventTarget): Press | null {
    const key = (target as Element).closest('button');
    const row = key?.parentElement;
    if (key === null || key.disabled || row == null) return null;
    return {
        key,
        row,
        box: key.getBoundingClientRect(),
        origin: measurePage(row),
        isEntered: false,
    };
}

function isOnKey({ row, box, origin }: Press, { clientX, clientY }: Touch): boolean {
    // Hat sich die Seite mitbewegt, galt die Geste ihr. Die Taste selbst sinkt immer ein.
    const hasMoved = measurePage(row).some(
        (value, index) => Math.abs(value - (origin[index] ?? value)) >= 1,
    );
    const isInside =
        clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom;
    return isInside && !hasMoved;
}

function enter(press: Press): void {
    press.isEntered = true;
    // Wie beim gewöhnlichen Antippen verliert ein Textfeld den Fokus, die Bildschirmtastatur geht zu.
    // Den Ring für die Bedienung mit der Tastatur bekommt die Taste dabei nicht.
    press.key.focus({ preventScroll: true, focusVisible: false });
    press.key.click();
}

/**
 * Nimmt Tasten so schnell an, wie zwei Daumen tippen. Browser melden nur für einen einzelnen Finger,
 * der kaum verrutscht, ein `click`; überlappen sich zwei Berührungen, fehlten sonst beide Zeichen.
 *
 * Eine Taste gilt, sobald der Finger auf ihr loslässt. Tasten, die vorher berührt und noch gehalten
 * werden, kommen dabei zuerst an die Reihe, damit die Ziffern in der getippten Folge stehen.
 * Maus, Tastatur und Vorleseprogramme lösen weiterhin das gewöhnliche `click` aus.
 */
export function enableTouchKeys(...areas: readonly HTMLElement[]): void {
    /** Berührte Tasten, die früheste zuerst */
    const presses = new Map<number, Press>();

    const release = (event: TouchEvent, touch: Touch): void => {
        const released = presses.get(touch.identifier);
        if (released === undefined) return;
        // Das `click` dieser Berührung käme zusätzlich.
        if (event.cancelable) event.preventDefault();
        if (!released.isEntered && isOnKey(released, touch)) {
            const held = new Map([...event.touches].map((other) => [other.identifier, other]));
            for (const [identifier, press] of presses) {
                if (press === released) break;
                const position = held.get(identifier);
                const isDue = position !== undefined && isOnKey(press, position);
                if (isDue && !press.isEntered) enter(press);
            }
            enter(released);
        }
        presses.delete(touch.identifier);
    };

    for (const area of areas) {
        area.addEventListener(
            'touchstart',
            ({ changedTouches, touches }) => {
                // Verschwindet eine Taste unter dem Finger, erfährt niemand von seinem Loslassen.
                const present = new Set([...touches].map(({ identifier }) => identifier));
                for (const identifier of presses.keys()) {
                    if (!present.has(identifier)) presses.delete(identifier);
                }
                for (const { identifier, target } of changedTouches) {
                    presses.delete(identifier);
                    const press = createPress(target);
                    if (press !== null) presses.set(identifier, press);
                }
            },
            { passive: true },
        );
        area.addEventListener('touchend', (event) => {
            for (const touch of event.changedTouches) release(event, touch);
        });
        area.addEventListener('touchcancel', ({ changedTouches }) => {
            for (const { identifier } of changedTouches) presses.delete(identifier);
        });
    }
}
