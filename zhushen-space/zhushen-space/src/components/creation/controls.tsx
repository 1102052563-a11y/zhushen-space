import type { ReactNode } from 'react';
import type { CreationDraft } from '../../systems/characterCreation';

export type DraftFields = {
  draft: CreationDraft;
  patch: (changes: Partial<CreationDraft>) => void;
};

export const input = 'block w-full min-w-0 rounded-lg border border-edge bg-void/70 px-3 py-2.5 text-base sm:text-sm min-h-11 text-slate-100 placeholder:text-dim/70 outline-none focus:border-god/70 focus:ring-1 focus:ring-god/25';
export const action = 'inline-flex min-h-11 min-w-0 items-center justify-center rounded-lg border border-edge px-2.5 text-sm text-slate-200 hover:border-god/50 hover:text-god transition-colors disabled:opacity-40 disabled:cursor-not-allowed';
export const accent = action + ' border-god/40 bg-god/10 text-god hover:bg-god/20';
export const panel = 'realm-sheet min-w-0 rounded-xl border border-edge bg-panel/90 p-3 sm:p-5 space-y-4';
export const hint = 'text-xs leading-relaxed text-dim';
export const choice = (selected: boolean) =>
  'min-w-0 min-h-11 px-2 rounded-lg text-sm border transition-colors ' + (selected
    ? 'border-god/60 bg-god/10 text-god font-semibold'
    : 'border-edge text-slate-200 hover:border-god/40 hover:text-god');

export function Heading({ n, title, children }: { n: number; title: string; children?: ReactNode }) {
  return <div className="realm-heading flex flex-wrap items-center gap-x-2.5 gap-y-1">
    <span aria-hidden className="font-mono text-xs font-semibold text-god tracking-widest">0{n}</span>
    <span aria-hidden className="h-3 w-px bg-god/30" />
    <h2 className="text-base font-bold text-slate-100">{title}</h2>
    {children && <div className="ml-auto text-xs text-dim">{children}</div>}
  </div>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0 space-y-1.5">
    <span className="block text-[13px] text-slate-300">{label}</span>
    {children}
  </label>;
}

export function LibraryChoice({ name, title, selected, choose, remove }: {
  name: string; title?: string; selected: boolean; choose: () => void; remove: () => void;
}) {
  return <div className={'inline-flex max-w-full items-stretch rounded-lg border ' +
    (selected ? 'border-god/60 bg-god/10 text-god' : 'border-edge text-slate-200')}>
    <button type="button" aria-pressed={selected} title={title} className="min-w-0 min-h-11 px-3 py-1 text-left text-sm [overflow-wrap:anywhere] hover:text-god" onClick={choose}>{name}</button>
    <button type="button" aria-label={'删除' + name} onClick={remove} className="w-11 shrink-0 border-l border-edge text-dim hover:text-blood">×</button>
  </div>;
}

export function Chevron({ open }: { open: boolean }) {
  return <svg aria-hidden viewBox="0 0 16 16" className={'w-4 h-4 shrink-0 transition-transform ' + (open ? 'rotate-180' : '')}
    fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 6l5 5 5-5" /></svg>;
}
