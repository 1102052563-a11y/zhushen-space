import { expect, it, vi } from 'vitest';
import { connectPluginGame, type PluginGameSnapshot } from '../platform/pluginGame';
import { hasEnabledPlugins, processPluginPrompts, setPluginEnabled } from '../plugins/host';
import { useVariables } from '../store/variableStore';
import type { ChatMessage } from './chatMessage';
import { PLUGIN_CHAT_KEY } from './pluginChatIdentity';
import { TurnManager } from './turnManager';

const harness = vi.hoisted(() => ({
  id: 'ST-Prompt-Template',
  load: vi.fn(async () => ({})),
  create: vi.fn(),
}));
vi.mock('../plugins/packages', () => ({
  bundled: [{ id: harness.id, name: '提示词模板', version: '1' }],
  requireId: vi.fn(), readPackage: harness.load,
}));
vi.mock('../plugins/frame', () => ({
  prepareModules: async () => ({}), createFrame: harness.create,
}));

// 使用正式 host、订阅和消息通道。仅替换浏览器外壳与插件包，无需网络。
it('未启用不读取插件，首次启用和重新读档直接带入当前游戏，变量变化不重跑正文', async () => {
  const sessions: PluginGameSnapshot[] = [];
  const updates: PluginGameSnapshot[] = [];
  const prompts: unknown[] = [];
  const ports: MessagePort[] = [];
  const vars = useVariables.getState();
  let frame: { onload?: () => void };
  harness.create.mockImplementation(() => {
    const shell = {
      style: {}, onload: undefined,
      contentWindow: {
        postMessage({ game }: { game: PluginGameSnapshot }, _origin: string, [port]: MessagePort[]) {
          sessions.push(structuredClone(game));
          ports.push(port);
          port.onmessage = ({ data }) => {
            if (data.action === 'prompts') prompts.push(data.data);
            if (data.action === 'sync') updates.push(data.data);
            if (data.seq) port.postMessage({ seq: data.seq, value: data.data });
          };
          port.postMessage({ type: 'ready', active: [harness.id] });
        },
      },
    };
    frame = shell;
    return shell;
  });
  vi.stubGlobal('document', {
    createElement: () => ({
      style: {}, setAttribute() {}, append() {}, addEventListener() {}, remove() {}, close() {},
    }),
    body: { append() { queueMicrotask(() => frame.onload?.()); } },
  });
  const turns = new TurnManager();
  let chat: ChatMessage[] = [{ id: 1, role: 'user', content: '第一局' }];
  const session = { rows: () => chat, turns };
  let disconnect = connectPluginGame(session);
  try {
    useVariables.setState({ variables: [
      { key: '好感', label: '好感', type: 'number', value: 3, showInStatusBar: true },
      { key: 'turn', label: '自定义回合', type: 'number', value: 20, showInStatusBar: false },
    ] });
    expect(hasEnabledPlugins()).toBe(false);
    expect(harness.load).not.toHaveBeenCalled();
    expect(localStorage.getItem(PLUGIN_CHAT_KEY)).toBeNull();
    await setPluginEnabled(harness.id, true);
    expect(harness.load).toHaveBeenCalledOnce();
    expect(sessions).toHaveLength(1);
    expect(sessions[0].messages).toEqual(chat);
    expect(sessions[0].variables).toMatchObject({ 好感: 3, custom: { turn: 20 } });
    useVariables.getState().setVariable('好感', 5);
    await vi.waitFor(() => expect(updates.at(-1)?.variables.好感).toBe(5));
    await processPluginPrompts([{ role: 'system', content: '正文' }], new AbortController().signal);
    expect(prompts).toHaveLength(1);
    disconnect();
    localStorage.setItem(PLUGIN_CHAT_KEY, 'game-00112233445566778899aabbccddeeff');
    chat = [{ id: 1, role: 'assistant', content: '读档后的当前楼层' }];
    disconnect = connectPluginGame(session);
    await vi.waitFor(() => expect(sessions).toHaveLength(2));
    expect(sessions[1].chatId).not.toBe(sessions[0].chatId);
    expect(sessions[1].messages).toEqual(chat);
    expect(prompts).toHaveLength(1);
    await setPluginEnabled(harness.id, false);
    expect(hasEnabledPlugins()).toBe(false);
    const count = updates.length;
    useVariables.getState().setVariable('好感', 8);
    await Promise.resolve();
    expect(updates).toHaveLength(count);
    expect(harness.load).toHaveBeenCalledTimes(2);
  } finally {
    disconnect();
    ports.forEach(port => port.close());
    vi.unstubAllGlobals();
    useVariables.setState(vars, true);
    localStorage.clear();
  }
});
