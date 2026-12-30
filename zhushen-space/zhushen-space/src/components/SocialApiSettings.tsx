import { useEffect, useRef, useState } from 'react';
import { useSettings } from '../store/settingsStore';
import { socialApiChain, type SocialFeature } from '../systems/socialApi';
import ApiEndpointEditor from './ApiEndpointEditor';
import ApiRoutePicker from './ApiRoutePicker';
import './SettingsApi.css';
import './SocialApiSettings.css';

// 未配置时只打开设置，不提交草稿，也不在配置完成后自动重发。
export function useSocialApiSettings(feature: SocialFeature) {
  const [open, setOpen] = useState(false);
  const show = () => setOpen(true);
  function ensureConfigured() {
    if (socialApiChain(feature).length) return true;
    show();
    return false;
  }
  return { show, ensureConfigured, dialog: open && <SocialApiSettings feature={feature} close={() => setOpen(false)} /> };
}

function SocialApiSettings({ feature, close }: { feature: SocialFeature; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const diary = feature === 'npcDiary';
  const name = diary ? 'NPC 日记' : '群聊';
  const api = useSettings(s => diary ? s.npcDiaryApi : s.groupChatApi);
  const update = useSettings(s => diary ? s.setNpcDiaryApi : s.setGroupChatApi);
  const hasLibrary = useSettings(s => s.apiLibrary.length > 0);
  const routed = useSettings(s => !!s.apiRoutes[feature]?.length);
  const model = useSettings(s => socialApiChain(feature, s)[0]?.modelId);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog ref={dialog} className="social-api" aria-label={name + ' API 设置'}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}
    onKeyDown={e => e.stopPropagation()}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <section>
      <header>
        <h3>{name} API 设置</h3>
        <button type="button" onClick={close}>完成</button>
      </header>
      <div className="social-api-body">
        <p>{diary ? '仅点击「生成日记」时生成新内容。' : '仅发送群消息、表情包或点击「潜水」时生成回复。'}设置自动保存在本机。</p>
        <p className="social-api-status" role="status" data-ready={!!model}>
          {model ? '当前模型 · ' + model : routed ? '所选接口均不可用，请更换或移除。' : '尚未配置完整的接口'}
        </p>
        {(hasLibrary || routed) && <ApiRoutePicker className="social-api-routes" routeKey={feature} fallbackHint="也可以直接填写下方的独立接口。"/>}
        {routed ? <p>移除全部路由后，可手动填写{name}接口。</p> : <>
          <h4>手动填写</h4>
          <ApiEndpointEditor api={api} update={update} quickPick={false} parameterNote={'仅用于' + name + '，修改后下次请求生效。'} />
        </>}
      </div>
    </section>
  </dialog>;
}
