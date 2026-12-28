import { isBrowserShortcut, setFlag } from './dom.ts';

/** Kennzeichnet den gewählten Reiter; nur er ist mit der Tabulatortaste erreichbar. */
export function markSelectedTab(tabs: readonly HTMLElement[], selected: HTMLElement): void {
    for (const tab of tabs) {
        setFlag(tab, 'aria-selected', tab === selected);
        tab.tabIndex = tab === selected ? 0 : -1;
    }
}

/** Pfeiltasten, Pos1 und Ende wechseln nach dem ARIA-Muster direkt zwischen den Reitern. */
export function enableTabKeys(tabs: readonly HTMLElement[]): void {
    tabs.forEach((tab, index) => {
        tab.addEventListener('keydown', (event) => {
            if (isBrowserShortcut(event)) return;
            const target = {
                ArrowRight: tabs[(index + 1) % tabs.length],
                ArrowLeft: tabs.at(index - 1),
                Home: tabs[0],
                End: tabs.at(-1),
            }[event.key];
            if (target === undefined) return;
            event.preventDefault();
            target.focus();
            target.click();
        });
    });
}
