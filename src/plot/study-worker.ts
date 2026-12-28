import { study, type Study, type StudyRequest } from './study.ts';

/** `ready` meldet einmal, dass der Worker geladen ist. */
export type StudyReply =
    { readonly type: 'ready' } | { readonly type: 'done'; readonly study: Study };

const reply = (message: StudyReply): void => {
    postMessage(message);
};

// Ausnahmen bleiben absichtlich unbehandelt: Sie erreichen die Oberfläche als `error`.
addEventListener('message', ({ data }: MessageEvent<StudyRequest>) => {
    reply({ type: 'done', study: study(data) });
});

reply({ type: 'ready' });
