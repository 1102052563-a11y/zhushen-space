type RecoveryChoice = 'continue' | 'keep' | 'stop';
let serial = 0;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, classes: string, text?: string) {
  const node = document.createElement(tag);
  node.className = classes;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function askStoryRecovery(
  reason: 'disconnect' | 'unconfirmed',
  text: string,
  signal: AbortSignal,
): Promise<RecoveryChoice> {
  if (signal.aborted || typeof document === 'undefined' || !document.body) return Promise.resolve('stop');
  const dialog = element('dialog', 'm-auto w-[min(92vw,32rem)] max-h-[88dvh] overflow-y-auto overscroll-contain rounded-2xl border border-edge bg-panel p-0 text-sm leading-relaxed text-[rgb(var(--c-ink))] shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm');
  if (typeof dialog.showModal !== 'function') return Promise.resolve('stop');

  const unconfirmed = reason === 'unconfirmed';
  const chars = Array.from(text.trimEnd());
  const id = 'story-recovery-' + ++serial;
  const header = element('header', 'border-b border-edge bg-god/5 px-5 py-4');
  const title = element('h2', 'text-lg font-semibold', unconfirmed ? '未收到正文结束标记' : '正文传输中断');
  title.id = id;
  title.tabIndex = -1;
  title.autofocus = true;
  const status = element('p', 'mt-1 text-god tabular-nums', `已收到 ${chars.length} 字 · 本回合尚未结算`);
  status.id = id + '-status';
  header.append(title, status);

  const body = element('div', 'space-y-3 px-5 py-4');
  const tail = element('blockquote', 'max-h-[30dvh] select-text overflow-y-auto whitespace-pre-wrap rounded-lg border-l-2 border-god/50 bg-void px-4 py-3 leading-7 [overflow-wrap:anywhere]',
    (chars.length > 150 ? '…' : '') + chars.slice(-150).join(''));
  tail.tabIndex = 0;
  tail.setAttribute('aria-label', '已收到的正文末尾');
  const notes = element('div', 'space-y-1');
  notes.id = id + '-notes';
  if (unconfirmed) notes.append(element('p', '', '请核对正文末尾，确认内容完整后再结算。'));
  notes.append(
    element('p', 'text-gold', '续写会再请求一次当前模型，可能产生费用。'),
    element('p', 'text-dim', '暂不结算时，仍可在「生成记录」中查看已收到的片段。'),
  );
  body.append(tail, notes);
  const actions = element('footer', 'flex flex-wrap gap-2 border-t border-edge px-5 py-4');
  dialog.setAttribute('aria-labelledby', title.id);
  dialog.setAttribute('aria-describedby', status.id + ' ' + notes.id);
  dialog.append(header, body, actions);

  return new Promise(resolve => {
    function finish(choice: RecoveryChoice) {
      signal.removeEventListener('abort', stop);
      dialog.onclose = null;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(choice);
    }
    function stop() { finish('stop'); }
    function action(label: string, choice: RecoveryChoice, colors: string) {
      const button = element('button', 'min-h-11 grow rounded-lg border px-3 font-medium focus-visible:outline-god ' + colors, label);
      button.type = 'button';
      button.onclick = () => finish(choice);
      actions.append(button);
    }
    action('暂不结算', 'stop', 'border-edge hover:bg-panel2');
    if (unconfirmed) action('确认完整并结算', 'keep', 'border-god/40 text-god hover:bg-god/10');
    action('从断处续写', 'continue', 'border-god bg-god text-void hover:brightness-110');

    dialog.oncancel = event => { event.preventDefault(); stop(); };
    dialog.onclose = stop;
    dialog.onkeydown = event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); stop(); }
    };
    signal.addEventListener('abort', stop, { once: true });
    document.body.append(dialog);
    try {
      dialog.showModal();
      tail.scrollTop = tail.scrollHeight;
    } catch { stop(); }
  });
}
