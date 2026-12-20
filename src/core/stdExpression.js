export function prepareStdExpression(raw, ansValue) {
    let expression = String(raw || '').trim();
    if (!expression) return '';

    if (ansValue !== null && /^[+×÷*/^]|mod\b/i.test(expression)) {
        expression = `(${ansValue})${expression}`;
    }
    return expression;
}

export function resolveAns(expression, ansValue) {
    const source = String(expression ?? '');
    if (!/\bAns\b/i.test(source)) return source;
    if (ansValue === null) throw new Error('ANS ist noch nicht verfügbar');
    return source.replace(/\bAns\b/gi, `(${ansValue})`);
}
