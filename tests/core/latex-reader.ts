/**
 * Strenger Leser für kopiertes LaTeX. Er kennt nur Befehle aus LaTeX und amsmath, meldet alles
 * andere als Fehler und übersetzt eine Formel in die Eingabesprache des Rechners. So zeigt ein
 * erneutes Rechnen, ob die Formel noch denselben Wert bedeutet.
 */

const RELATIONS = [' = ', '\\approx'] as const;
const SYMBOLS: Readonly<Record<string, string>> = {
    '\\pi': 'π',
    '\\gamma': 'γ',
    '\\infty': '∞',
};
const OPERATORS: Readonly<Record<string, string>> = {
    '+': '+',
    '-': '-',
    ';': ';',
    '\\cdot': '×',
    '\\times': '×',
    '\\div': '÷',
    '\\bmod': ' mod ',
};
const POSTFIXES: Readonly<Record<string, string>> = { '!': '!', '\\%': '%' };
const FUNCTIONS: Readonly<Record<string, string>> = Object.fromEntries(
    'arccos arcsin arctan cos cosh cot csc ln log sec sin sinh tan tanh'
        .split(' ')
        .map((name) => [`\\${name}`, name]),
);
/** \operatorname setzt jeden Namen; hier stehen die, die der Rechner schreibt. */
const NAMED: Readonly<Record<string, string>> = {
    ...Object.fromEntries(
        'C Ci Ei S Si ceil erf erfi floor ggT kgV round'.split(' ').map((name) => [name, name]),
    ),
    arcosh: 'acosh',
    arsinh: 'asinh',
    artanh: 'atanh',
};

type Kind = 'fraction' | 'number' | 'operand' | 'operator' | 'postfix' | 'power';
interface Part {
    readonly kind: Kind;
    readonly source: string;
}

class LatexReader {
    readonly #tokens: readonly string[];
    #position = 0;

    constructor(latex: string) {
        const raw = /[^ -~]|(?<!\\)%/.exec(latex);
        if (raw !== null) throw new Error(`Zeichen ohne LaTeX-Befehl: ${raw[0]}`);
        // Benachbarte Ziffern verschmelzen im Satz zu einer Zahl, auch über Leerzeichen hinweg.
        this.#tokens =
            latex.replace(/(?<=[\d.]) +(?=[\d.])/g, '').match(/\\[a-zA-Z]+|\\.|[\d.]+|\S/g) ?? [];
    }

    read(): string {
        const source = this.#row();
        if (this.#peek() !== undefined) throw new Error(`Unerwartet: ${this.#peek() ?? ''}`);
        return source;
    }

    #peek(): string | undefined {
        return this.#tokens[this.#position];
    }

    #next(): string {
        this.#position += 1;
        return this.#tokens[this.#position - 1] ?? '';
    }

    #accept(token: string): boolean {
        if (this.#peek() !== token) return false;
        this.#position += 1;
        return true;
    }

    #expect(token: string): void {
        const found = this.#next();
        if (found !== token) throw new Error(`Erwartet ${token}, gefunden ${found}`);
    }

    #group(): string {
        this.#expect('{');
        const content = this.#row();
        this.#expect('}');
        return content;
    }

    /** Inhalt als Buchstabenfolge, etwa in \mathrm{e} */
    #word(): string {
        this.#expect('{');
        let word = '';
        while (this.#peek() !== '}') word += this.#next();
        this.#expect('}');
        return word;
    }

    #row(): string {
        const parts: Part[] = [];
        for (;;) {
            const token = this.#peek();
            if (token === undefined || token === '}' || token === ']' || token === '\\right') break;
            if (this.#accept('\\,')) continue;
            const part = this.#part();
            const previous = parts.at(-1);
            const isJoined = part.kind !== 'operator' && part.kind !== 'postfix';
            if (isJoined && previous !== undefined && previous.kind !== 'operator') {
                if (part.kind === 'number' && previous.kind === 'number') {
                    throw new Error('Zwei Zahlen ohne Malzeichen');
                }
                parts.push({ kind: 'operator', source: '×' });
            }
            parts.push(part);
        }
        return parts.map(({ source }) => source).join('');
    }

    #part(): Part {
        const token = this.#next();
        const postfix = POSTFIXES[token];
        if (postfix !== undefined) return { kind: 'postfix', source: postfix };
        const sign = OPERATORS[token];
        if (sign !== undefined) return { kind: 'operator', source: sign };
        if (token === '\\mathbin') {
            this.#expect('{');
            this.#expect('\\mathrm');
            const name = this.#word();
            this.#expect('}');
            if (name !== 'nCr' && name !== 'nPr') throw new Error(`Unbekannt: ${name}`);
            return { kind: 'operator', source: ` ${name} ` };
        }
        if (token === '\\operatorname') {
            const name = this.#word();
            const known = NAMED[name];
            if (known === undefined) throw new Error(`Unbekannter Name: ${name}`);
            return this.#call(known);
        }
        const name = FUNCTIONS[token];
        return name === undefined ? this.#scripts(this.#atom(token)) : this.#call(name);
    }

    #atom(token: string): Part {
        const symbol = SYMBOLS[token];
        if (symbol !== undefined) return { kind: 'operand', source: symbol };
        if (/^[\d.]+$/.test(token)) return { kind: 'number', source: token };
        if (/^[a-z]$/.test(token)) {
            if (token === 'e') throw new Error('Kursives e statt der Eulerschen Zahl');
            return { kind: 'operand', source: token };
        }
        switch (token) {
            case '\\mathrm': {
                const word = this.#word();
                if (word !== 'e') throw new Error(`Unbekannt: \\mathrm{${word}}`);
                return { kind: 'operand', source: 'e' };
            }
            case '\\text': {
                const word = this.#word();
                if (word !== 'Ans') throw new Error(`Text in der Formel: ${word}`);
                return { kind: 'operand', source: 'Ans' };
            }
            case '\\frac':
                return { kind: 'fraction', source: `((${this.#group()})/(${this.#group()}))` };
            case '\\sqrt': {
                if (!this.#accept('[')) return { kind: 'operand', source: `√(${this.#group()})` };
                const index = this.#row();
                this.#expect(']');
                const radicand = this.#group();
                const source = index === '3' ? `∛(${radicand})` : `((${radicand})^(1/${index}))`;
                return { kind: 'operand', source };
            }
            case '\\left':
                return { kind: 'operand', source: this.#fenced() };
            default:
                throw new Error(`Unbekannter Befehl: ${token}`);
        }
    }

    /** Liest nach \left bis einschließlich \right. */
    #fenced(): string {
        const open = this.#next();
        if (open !== '(' && open !== '|') throw new Error(`Unbekannte Klammer: ${open}`);
        const body = this.#row();
        this.#expect('\\right');
        this.#expect(open === '(' ? ')' : '|');
        return open === '(' ? `(${body})` : `abs(${body})`;
    }

    #scripts(base: Part): Part {
        if (!this.#accept('^')) return base;
        if (base.kind === 'fraction') throw new Error('Exponent an einem Bruch ohne Klammern');
        const { kind, source } = this.#exponentOf(base);
        // Zwei Hochstellungen hintereinander lehnt TeX ab.
        if (this.#peek() === '^' || this.#peek() === "'") throw new Error('Double superscript');
        return { kind, source };
    }

    #exponentOf(base: Part): Part {
        if (this.#tokens[this.#position + 1] !== '\\circ') {
            return { kind: 'power', source: `(${base.source}^(${this.#group()}))` };
        }
        this.#expect('{');
        this.#expect('\\circ');
        this.#expect('}');
        let angle = `${base.source}°`;
        for (const [marks, name] of [
            ["'", '′'],
            ["''", '″'],
        ] as const) {
            const ahead = this.#tokens.slice(this.#position, this.#position + 5);
            const length = 2 + marks.length;
            const isNext =
                ahead[0] === '\\,' &&
                ahead.slice(2, length).join('') === marks &&
                ahead[length] !== "'";
            if (!isNext) continue;
            angle += `${ahead[1] ?? ''}${name}`;
            this.#position += length;
        }
        return { kind: 'power', source: `(${angle})` };
    }

    /** \sin\left(x\right), \sin^{2}\left(x\right) und \log_{2}\left(x\right) */
    #call(name: string): Part {
        const base = this.#accept('_') ? this.#group() : null;
        const exponent = this.#accept('^') ? this.#group() : null;
        this.#expect('\\left');
        const inner = this.#fenced();
        const list = inner.startsWith('abs') ? `(${inner})` : inner;
        const source = base === null ? `${name}${list}` : `${name}(${list}; ${base})`;
        const call: Part = { kind: 'operand', source };
        return exponent === null
            ? this.#scripts(call)
            : { kind: 'power', source: `(${source}^(${exponent}))` };
    }
}

/** Die einzelnen Seiten einer Gleichungskette in der Eingabesprache */
export function readLatex(latex: string): string[] {
    const [equality, approximation] = RELATIONS;
    return latex
        .replaceAll(approximation, equality)
        .split(equality)
        .filter((side) => side.trim() !== '')
        .map((side) => new LatexReader(side).read());
}
