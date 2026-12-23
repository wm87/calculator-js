import { requireElement } from './dom.ts';

const DURATION_MS = 4000;
const FADE_MS = 250;

export interface Intro {
    readonly isDismissed: () => boolean;
    readonly start: () => void;
    readonly dismiss: () => void;
    readonly cancel: () => void;
}

export function createIntro(onChange: () => void): Intro {
    const screen = requireElement('#view0', HTMLElement);
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer: number | undefined;
    let dismissed = false;

    const finish = (): void => {
        clearTimeout(timer);
        dismissed = true;
        screen.classList.remove('intro-fading', 'is-booting');
        screen.hidden = true;
        onChange();
    };

    return {
        isDismissed: () => dismissed,
        dismiss: () => {
            if (!dismissed) finish();
        },
        cancel: () => {
            clearTimeout(timer);
        },
        start: () => {
            clearTimeout(timer);
            if (reducedMotion.matches) {
                finish();
                return;
            }
            dismissed = false;
            screen.hidden = false;
            screen.classList.remove('intro-fading', 'is-booting');
            screen.getBoundingClientRect(); // Reflow, damit die Fortschrittsanimation neu startet.
            screen.classList.add('is-booting');
            onChange();
            timer = window.setTimeout(() => {
                screen.classList.add('intro-fading');
                timer = window.setTimeout(finish, FADE_MS);
            }, DURATION_MS);
        },
    };
}
