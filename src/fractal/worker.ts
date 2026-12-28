import type { Reply, Request } from './messages.ts';
import { createTaskRunner } from './tasks.ts';

const run = createTaskRunner();
const reply = (message: Reply, transfer: Transferable[] = []): void => {
    postMessage(message, { transfer });
};

// Ausnahmen bleiben absichtlich unbehandelt: Sie erreichen die Oberfläche als `error`, und die
// lässt den Auftrag scheitern und löst den Worker ab.
addEventListener('message', ({ data }: MessageEvent<Request>) => {
    const outcome = run(data);
    if (outcome !== null) reply({ type: 'result', result: outcome.result }, outcome.transfer);
});
addEventListener('messageerror', () => {
    throw new Error('Auftrag nicht lesbar');
});

reply({ type: 'ready' });
