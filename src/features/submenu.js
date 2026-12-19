// src/features/submenu.js
const SUBMENU_CONFIGS = {
    view2: [
        { type: 'button', id: 'decToBin', label: 'dec ➔ bin' },
        { type: 'button', id: 'decToOct', label: 'dec ➔ oct' },
        { type: 'button', id: 'decToHex', label: 'dec ➔ hex' },
        { type: 'button', id: 'binToDec', label: 'bin ➔ dec' },
        { type: 'button', id: 'octToDec', label: 'oct ➔ dec' },
        { type: 'button', id: 'hexToDec', label: 'hex ➔ dec' },
    ],
    view3: [
        { type: 'input', id: 'plotInput', placeholder: 'z. B. sin(x)' },
        { type: 'button', id: 'analyzeBtn', label: 'Show' },
        { type: 'button', id: 'reset-zoom', label: 'Res' },
        { type: 'label', forId: 'minX', text: 'Intervall:' },
        { type: 'input', id: 'minX', inputType: 'number', value: '-10' },
        { type: 'label', forId: 'maxX', text: 'bis:' },
        { type: 'input', id: 'maxX', inputType: 'number', value: '10' },
        { type: 'button', id: 'openAnalyseBtn', label: 'Analyse' },
    ],
    view4: [
        { type: 'button', className: 'sub-btn func', value: 'sin(', label: 'sin' },
        { type: 'button', className: 'sub-btn func', value: 'cos(', label: 'cos' },
        { type: 'button', className: 'sub-btn func', value: 'tan(', label: 'tan' },
        { type: 'button', className: 'sub-btn func', value: 'sin⁻¹', label: 'sin⁻¹' },
        { type: 'button', className: 'sub-btn func', value: 'cos⁻¹', label: 'cos⁻¹' },
        { type: 'button', className: 'sub-btn func', value: 'tan⁻¹', label: 'tan⁻¹' },
    ],
};

export function renderSubmenu(container, viewId) {
    if (!container) return;
    const items = SUBMENU_CONFIGS[viewId] ?? [];
    if (items.length === 0) {
        container.replaceChildren();
        container.hidden = true;
        return;
    }

    const fragment = document.createDocumentFragment();
    for (const item of items) {
        if (item.type === 'label') {
            const label = document.createElement('label');
            label.htmlFor = item.forId;
            label.textContent = item.text;
            fragment.appendChild(label);
        } else if (item.type === 'input') {
            const input = document.createElement('input');
            input.type = item.inputType ?? 'text';
            input.id = item.id;
            if (item.placeholder) input.placeholder = item.placeholder;
            if (item.value !== undefined) input.value = item.value;
            fragment.appendChild(input);
        } else {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = item.className ?? 'sub-btn';
            if (item.id) btn.id = item.id;
            if (item.value) btn.dataset.value = item.value;
            btn.textContent = item.label;
            fragment.appendChild(btn);
        }
    }

    container.replaceChildren(fragment);
    container.hidden = false;
}
