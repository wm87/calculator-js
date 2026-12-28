import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableTouchKeys } from '../../src/ui/touch-keys.ts';
import { query } from './harness.ts';

const KEY = { width: 60, height: 40 } as const;
/** Verschiebung der ganzen Reihe, als hätte jemand gescrollt */
let scrolled = 0;
let entered: string[] = [];

interface Finger {
    readonly identifier: number;
    readonly target: Element;
    clientX: number;
    clientY: number;
}
let fingers: Finger[] = [];

const key = (label: string): HTMLButtonElement => query(`[data-key="${label}"]`);
const left = (label: string): number => '123'.indexOf(label) * KEY.width;

function send(type: string, finger: Finger, target = finger.target): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { touches: fingers, changedTouches: [finger] });
    target.dispatchEvent(event);
    return event;
}

function touch(
    label: string,
    identifier = Math.max(-1, ...fingers.map((f) => f.identifier)) + 1,
): Finger {
    const finger = {
        identifier,
        target: key(label),
        clientX: left(label) + KEY.width / 2,
        clientY: KEY.height / 2,
    };
    fingers = [...fingers, finger];
    send('touchstart', finger);
    return finger;
}

function release(finger: Finger, type = 'touchend'): Event {
    fingers = fingers.filter((other) => other !== finger);
    return send(type, finger);
}

beforeEach(() => {
    [scrolled, entered, fingers] = [0, [], []];
    const row = document.createElement('div');
    row.getBoundingClientRect = () => new DOMRect(0, -scrolled, 3 * KEY.width, KEY.height);
    for (const label of ['1', '2', '3']) {
        const element = document.createElement('button');
        element.dataset['key'] = label;
        element.getBoundingClientRect = () =>
            new DOMRect(left(label), -scrolled, KEY.width, KEY.height);
        element.addEventListener('click', () => {
            entered.push(label);
        });
        row.append(element);
    }
    document.body.replaceChildren(row);
    enableTouchKeys(row);
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe('Tasten unter mehreren Fingern', () => {
    it('gibt einen einzelnen Tipp genau einmal ein', () => {
        const focus = vi.spyOn(key('1'), 'focus');
        const event = release(touch('1'));
        // Den Ring für die Bedienung mit der Tastatur bekommt auch eine angetippte Taste nie.
        expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true, focusVisible: false });
        expect(entered).toEqual(['1']);
        // Sonst käme das `click` des Browsers noch dazu.
        expect(event.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(key('1'));
        key('2').click();
        expect(entered).toEqual(['1', '2']);
    });

    it.each([
        ['in der Reihenfolge der Berührung', [0, 1]],
        ['auch wenn der erste Finger länger liegen bleibt', [1, 0]],
    ] as const)('hält zwei überlappende Tipps auseinander, %s', (_, order) => {
        const held = [touch('1'), touch('2')];
        for (const index of order) {
            const finger = held[index];
            if (finger !== undefined) release(finger);
        }
        expect(entered).toEqual(['1', '2']);
    });

    it('nimmt weitere Tasten an, während eine gehalten wird', () => {
        const thumb = touch('1');
        release(touch('2'));
        release(touch('3'));
        release(touch('2'));
        release(thumb);
        expect(entered).toEqual(['1', '2', '3', '2']);
    });

    it('verzeiht ein Verrutschen innerhalb der Taste, nicht daneben', () => {
        const finger = touch('1');
        finger.clientX += 25;
        release(finger);
        expect(entered).toEqual(['1']);
        const missed = touch('1');
        missed.clientX += KEY.width;
        release(missed);
        expect(entered).toEqual(['1']);
    });

    it('tippt nicht beim Scrollen, Aufziehen oder Abbruch', () => {
        const finger = touch('1');
        scrolled = 20;
        release(finger);
        scrolled = 0;
        const pinch = [touch('1'), touch('3')];
        for (const other of pinch) other.clientY += 100;
        for (const other of pinch) release(other);
        release(touch('2'), 'touchcancel');
        expect(entered).toEqual([]);
    });

    it.each([
        ['zur Seite schiebt', { offsetLeft: 83 }],
        ['nach unten schiebt', { offsetTop: 20 }],
        ['weiter aufzieht', { width: 260 }],
    ])('tippt nicht, wenn man eine vergrößerte Seite %s', (_, change) => {
        const view = { offsetLeft: 60, offsetTop: 110, width: 274 };
        vi.stubGlobal('visualViewport', view);
        release(touch('1'));
        expect(entered).toEqual(['1']);
        // Der Ausschnitt folgt den Fingern; auf die Seite bezogen bleiben sie über ihren Tasten.
        const held = [touch('1'), touch('3')];
        Object.assign(view, change);
        for (const finger of held) release(finger);
        expect(entered).toEqual(['1']);
        release(touch('2'));
        expect(entered).toEqual(['1', '2']);
    });

    it('übergeht gesperrte Tasten und Berührungen daneben', () => {
        key('1').disabled = true;
        const event = release(touch('1'));
        expect(event.defaultPrevented).toBe(false);
        const row = query('div');
        const finger = { identifier: 0, target: row, clientX: 0, clientY: 0 };
        expect(send('touchstart', finger).defaultPrevented).toBe(false);
        expect(send('touchend', finger).defaultPrevented).toBe(false);
        expect(entered).toEqual([]);
    });

    it('verwechselt eine verschwundene Taste nicht mit der nächsten Berührung', () => {
        const first = touch('1');
        const second = touch('2');
        key('1').addEventListener('click', () => {
            second.target.remove();
        });
        release(first);
        // Das Loslassen erreicht nur noch die entfernte Taste.
        fingers = [];
        const next = [touch('3', 0), touch('1', 1)];
        for (const finger of next) release(finger);
        expect(entered).toEqual(['1', '3', '1']);
    });
});
