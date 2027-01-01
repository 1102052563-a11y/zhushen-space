import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSkillTree } from '../store/skillTreeStore'
import { useItems } from '../store/itemStore'
import { usePlayer } from '../store/playerStore'
import { useCombat } from '../store/combatStore'
import { useMisc } from '../store/miscStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { draftGrowth } from '../systems/growthLinks'
import { MOLIAN_TREE_ID, type MolianState } from '../systems/molian'
import { MOLIAN_ROUTES as routes, MOLIAN_STAGES as stages } from '../systems/molianCatalog'
import { molianDesk, runMolianAction, type MolianAction } from '../systems/molianRuntime'
import { MolianPractice } from './MolianPractice'
import './MiefaPanel.css'
import './MolianPanel.css'

const entry = '入门与装备', masters = '师承与试修', flame = '意志黑焰', ascent = '攀行录'
const relic = '罪目魔镰', quest = '因果与委托', guide = '十四阶总览', history = '传承记录'
const groups = [entry, masters, flame, ascent, relic, quest]
const routeOf = (s: MolianState) => routes.find(p => p.id === s.route)
const stepName = (n: number) => n < 3 ? '未凝聚' : stages[n - 1]?.fire[0] || '未凝聚'
type Props = {close: () => void; preview: boolean; select:(nodeId?: string) => void}

export function MolianPanel(props: Props) {
  const [open, setOpen] = useState(false)
  const s = useSkillTree(v => v.progress.B1?.molian)
  const status = props.preview ? '未启用' : !s?.nodes.includes('A0') ? '待点亮挂镰与回镰'
    : s.trial ? (s.evidence.includes(s.trial.id) ? '待交付' : '试炼中')
    : !s.weapon ? '待装备镰' : [routeOf(s)?.name || '未定主道', stepName(s.fire)].join(' · ')
  return <div className="path-current mln-entry">
    <span>魔镰 · {status}</span>
    <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>魔镰传承 ›</button>
    {open && createPortal(<MolianDesk {...props} back={() => setOpen(false)}/>, document.body)}
  </div>
}

function Crest() {
  return <svg className="mln-crest" viewBox="0 0 52 52" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.55">
    <circle cx="26" cy="26" r="22" opacity=".36" strokeDasharray="85 6 2 8"/>
    <path d="M9 47 46 6M11 48 47 8M5 29Q13 5 42 11L36 17Q22 12 5 29Z"/>
    <path d="M38 8 45 12 42 18 35 15Z" fill="currentColor"/>
    <path d="M41 15Q48 24 40 38" strokeDasharray="2 2"/>
  </svg>
}

function ChapterList({s, tier, fireOnly}: {s: MolianState; tier: number; fireOnly?: boolean}) {
  const active = fireOnly ? s.fire : s.stage
  const [index, setIndex] = useState(Math.max(0, Math.min(13, (active || 1) - 1)))
  const chapter = stages[index]
  const known = tier >= 5 || index < 4
  return <>
    <div className="mln-track" role="group" aria-label={fireOnly ? '黑焰进化' : '职业阶位'}>
      {stages.map((v, i) => <button key={v.tier} onClick={() => setIndex(i)} data-learned={active > i} aria-pressed={i === index}>
        {v.tier}{active > i && <span aria-label="已习得"> ✓</span>}
      </button>)}
    </div>
    <section>
      <small>{chapter.tier}　·　{chapter.level}　·　{active > index ? '已修习' : '未修习'}</small>
      {!known ? <p>五阶后可查阅这段传承。</p> : fireOnly ? <>
        <h3>{index < 2 ? '未凝聚 · '+chapter.short : chapter.fire[0]}</h3>
        <p>{chapter.fire[2]}</p><small>领悟条件　{chapter.fire[1]}</small>
      </> : <>
        <h3>{chapter.title}</h3>
        <p>{chapter.learn}</p>
        <small>考题　{chapter.quest}</small>
        {routes.map((route,i) => <p key={route.id}><b>{route.name}　</b>{chapter.ways[i]}</p>)}
        {index >= 7 && <small>共通与主修课共需 {chapter.c} 颗灵魂晶魄，累计 {chapter.sum} 颗。</small>}
      </>}
    </section>
  </>
}

function Lineages({s,tier}: {s:MolianState; tier:number}) {
  const [branch, choose] = useState(s.route || routes[0].id)
  const i = routes.findIndex(p => p.id === branch), line = routes[i]
  return <section>
    <div className="mln-lines">
      {routes.map(l => <button type="button" key={l.id} aria-pressed={l.id === branch} onClick={() => choose(l.id)}>
        <b>{l.name}{s.route===l.id?' ✓':''}</b><span>{tier < 5 ? l.style.split(' · ')[0] : l.mentor}</span>
      </button>)}
    </div>
    <h3>{line.style}</h3>
    <p>{line.desc}</p><small>{line.weakness}</small>
    <p>{tier < 5 ? '三、四阶可以在演练中借招，离场后归还。' : [4,5,6].map(n => stages[n].words[i]).join(' → ')}</p>
    <div className="mln-hint">这里仅对照三路。{s.route ? '当前主修为'+routeOf(s)?.name+'，已学的其他路线不会叠加。' : '五阶完成试修后，在下方确认主修。'}</div>
  </section>
}

function RelicPanel({s}: {s: MolianState}) {
  return <section>
    <h3>{s.refused ? '真品拒主' : s.relicOn ? '持有真品 · 已响应' : s.relic ? '真品尚未启用' : '未绑定罪目魔镰'}</h3>
    <p>真品仅有一把。即使从未持有，也能用普通镰完成全部修习。</p>
    {s.relic && <>
      <div className="mln-eyes" aria-label={'已开放 '+s.eyes+' 眼'}>{[1,2,3,4,5].map(i=>
        <svg key={i} data-lit={i <= s.eyes} viewBox="0 0 40 26" aria-hidden="true"><path d="M1 13Q20 -8 39 13Q20 34 1 13Z"/>
          <path d="M20 4Q12 13 20 22Q28 13 20 4Z" fill="currentColor"/></svg>)}</div>
      <p>适应 {s.adapt || 0}/2　·　最多可开 {s.eyes}/5 眼　·　实战中须重新饮血开眼。</p>
      {s.overdrawn && <p className="mf-lock">本世界已有越界记录，继续借力可能引起拒主。</p>}
    </>}
    <p>普通镰 · {s.ordinary ? '已习得归鞘' : '尚未习得归鞘'}</p>
    <small>魔镰之眸　{s.eyeFate || '尚无线索'}。这件遗留物单独记录，不占罪目眼位。</small>
  </section>
}

function Consequences({s}: {s:MolianState}) {
  const terms = [s.noHeal && '黑焰治疗已封闭', s.lightSpent && '向光已使用', s.reserve && '已预留同行撤离',
    s.stage >= 13 && (s.retreat ? '归途可用' : '归途已使用')].filter(Boolean)
  return <section>
    <h3>世界里的痕迹</h3>
    {s.tracked && <p>追踪　{s.tracked}</p>}
    <p>黑水桥　{s.bridge || '暂无记录'}</p>
    <p>人情　{s.favors?.join('、') || '无'}</p>
    {s.avatars?.map((part,i) => <p key={i}>化身 {i+1}　{part ? part+'永久受损' : '完好'}</p>)}
    {!!terms.length && <small>{terms.join('　·　')}</small>}
    {s.history?.map((item,i) => <p key={i}>{item}</p>)}
  </section>
}

function MolianDesk({preview, back, close, select}: Props & {back:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null), scroll = useRef<HTMLDivElement>(null)
  const tree = useSkillTree(v => v.trees[MOLIAN_TREE_ID])
  useSkillTree(v => v.progress.B1)
  usePlayer(v => v.profile)
  useCombat(v => v.battle.active)
  useMisc(v => v.worldTime)
  useMisc(v => v.worldName)
  useMisc(v => v.paradiseTime)
  useWorldRecord(v => v.activeId)
  useWorldRecord(v => v.records)
  const items = useItems(v => v.items)
  const {s,c,actions,blocked,ready} = molianDesk()
  const trial = preview || !s.nodes.includes('A0') ? undefined : s.trial, task = actions.find(action => action.id === trial?.id)
  const [tab, setTab] = useState<string>(preview ? guide : task?.group ?? entry)
  const [notice, say] = useState('')
  const [text, search] = useState('')
  const [only, limit] = useState(false)
  const [selected, pick] = useState('')
  const line = routeOf(s)
  const lit = s.nodes.includes('A0')
  const tier = c.tier
  const weapon = items.find(i => i.id === s.weapon)
  const crystals = c.crystals
  const tabs = [...new Set([...groups, ...actions.map(action => action.group), guide, history])]
  const list = actions.filter(a => a.group === tab && a.id !== trial?.id)
  const visible = list.filter(a => (!only || !a.lock) && [a.title,a.desc,a.trial,a.lock,a.cost].join(' ').includes(text.trim()))
    .sort((a,b) => Number(!!a.lock)-Number(!!b.lock))
  const next = stages[Math.max(s.stage, 7)]
  const learned = tree.nodes.filter(n => s.nodes.includes(n.id) && !n.socket && !n.sink)
  const selectedNode = learned.find(n => n.id === selected)
  const status = preview ? '回到星图，免费点亮「挂镰与回镰」即可入门。'
    : blocked || notice || (!lit ? '在星图免费点亮「挂镰与回镰」后即可指定武器。' :
      !s.weapon ? '持镰出战或继续加点前，请指定实镰或领取免费练习镰。' :
      !s.weaponReady ? '指定的镰未装备或已失效，请核对装备。' : trial ? ready ? '凭证已收齐，回到试炼卡交付。' :
      '已在追踪试炼。完成后请回这里亲自交付。' : '切换主修会暂停魔镰能力，已完成的选择和代价保留。')
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  },[])
  useEffect(() => { scroll.current?.scrollTo(0,0) }, [tab])
  function switchTab(key:string) {
    setTab(key); say(''); search(''); limit(false)
  }
  function run(action?: MolianAction) {
    if (preview || blocked || action?.lock || (trial && action && (!ready || trial.id !== action.id))) return
    const danger = !action ? '放弃本次试炼及尚未交付的进度？' : !action.trial || ready ? action.danger : ''
    if (danger && !window.confirm([action?.title,action?.cost,
      action && s.beneficiary && '代偿受益人　' + s.beneficiary,danger].filter(Boolean).join('\n'))) return
    try {
      const msg = runMolianAction(action?.id ?? 'cancel', s.revision, true)
      say(msg)
      scroll.current?.scrollTo(0,0)
    } catch (error) {
      say(error instanceof Error ? error.message : String(error))
    }
  }
  function send() {
    if (!trial || blocked || preview) return
    draftGrowth('我继续进行魔镰试炼「' + trial.title + '」。' + trial.text + ' 请根据现场实际进展判定。')
    back(); close()
  }
  function jump(id:string) {
    back(); select(id)
  }
  return <dialog ref={dialog} aria-label="魔镰传承" className="mf-desk mln-desk"
    onKeyDown={e=>e.stopPropagation()} onCancel={e => { e.preventDefault(); back() }}
    onClick={e => { e.stopPropagation(); if (e.target === dialog.current) back() }}>
    <div className="mf-frame">
      <div className="mf-top">
        <div className="mln-heading"><Crest/><div><small>{stages[tier - 1]?.tier}　/　{preview ? '未启用' : lit ? line?.name || '共通修行' : '待初醒'}</small><h2>魔镰传承</h2></div></div>
        <div className="mf-balance">
          <span>黑焰 <b>{stepName(s.fire)}</b></span>
          {lit && s.nodes.includes('E3') && <span>本源 <b>{s.origin || 0}/100</b></span>}
          <span>灵魂晶魄 <b>{crystals}</b></span>
        </div>
        <button type="button" onClick={back}>返回星图</button>
      </div>
      <div className="mf-body">
        <nav aria-label="魔镰修习分类">{tabs.map(key => {
          const count = preview || blocked || trial ? 0 : actions.filter(a => a.group===key && !a.lock).length
          return <button key={key} aria-pressed={tab===key} onClick={() => switchTab(key)}>
            {key}{count > 0 && <i aria-label={count+' 项可修'}>{count}</i>}
          </button>
        })}</nav>
        <div className="mf-main">
          <div className="mf-status" role="status">{status}</div>
          <div ref={scroll} className="mf-scroll">
            {trial && <section className="mf-trial">
              <small>{ready ? '已通过 · 待交付' : '正在追踪'}</small>
              <h3>{trial.title}</h3>
              <p>{trial.text}</p>
              {ready && s.testimony && <p>见证　{s.testimony}</p>}
              {ready && s.beneficiary && <p className="mf-lock">代偿受益人　{s.beneficiary}</p>}
              {task?.cost && <p>交付条件　{task.cost}</p>}
              {!ready && !blocked && /^(blood|dance|hunt)\.try[12]$/.test(trial.id) &&
                <MolianPractice key={trial.token} token={trial.token} armed={!!s.weaponReady}/>}
              <div className="mf-controls">
                {ready ? <button className="mf-gold" disabled={!!blocked || !task || !!task.lock} onClick={() => run(task)}>交付试炼</button>
                  : <button className="mf-gold" disabled={!!blocked} onClick={send}>带入行动</button>}
                <button disabled={!!blocked} onClick={() => run()}>放弃试炼</button>
                <span>{task?.lock || (!task ? '条件已变，请恢复条件或放弃。' : !ready ? '生成可编辑草稿，发送后按行动结果判定。' : '确认后才会结算。')}</span>
              </div>
            </section>}
            {tab === entry && <section>
              <h3>{lit ? weapon?.name || '选择实镰或领取绑定练习镰' : '挂镰与回镰'}</h3>
              {lit ? <>
                <p>{weapon?.gradeDesc}　{s.weaponReady ? '已装备' : '暂不可用'}　·　{line ? line.style : '三阶开始试修，五阶选定主道。'}</p>
                <div className="mf-controls">
                  <button onClick={() => jump('A1')}>查看镰术专精</button>
                  <button onClick={() => jump('A2')}>查看稳腕</button>
                  <button onClick={() => switchTab(masters)}>查看三路师承</button>
                </div>
              </> : <>
                <p>点亮第一颗星即可入门，不消耗潜能，也不会更换主手武器。入门后可在这里选择实镰或免费领取练习镰。</p>
                <div className="mf-controls"><button className="mf-gold" onClick={() => jump('A0')}>前往星图 · 挂镰与回镰</button></div>
              </>}
              {!lit && <small>同名职业、他人授予的招式和背包里的镰刀都不会自动启用魔镰。</small>}
            </section>}
            {tab === masters && <>
              <Lineages s={s} tier={tier}/>
              {(s.mentor || s.observation) && <p>师承　{s.mentor || '未选'}　·　观察课　{routes.find(r => r.id === s.observation)?.name || '无'}</p>}
            </>}
            {tab === flame && <>
              <h3>黑焰 · {stepName(s.fire)}</h3>
              <p>收势、截势与保护他人可积攒意志，最多三缕。{s.lockLast ? '已留住最后一缕火。' : '火焰随修习进化。'}</p>
              <ChapterList s={s} tier={tier} fireOnly/>
            </>}
            {tab === ascent && <section>
              <h3>{next ? '下一课 · '+next.tier+' · '+next.short : '攀行录已修毕'}</h3>
              <progress aria-label="攀行录课次" value={Math.max(0, s.stage - 7)} max={7}/>
              <p>七阶终极点亮后，八阶起按顺序交付共通和主修课。每次只收一笔学费。</p>
              {s.stage < 7 && <small>先在「师承与试修」完成两次试修与选路，再回星图点亮终极。</small>}
              {next && tier>=5 && <p>{next.quest}</p>}
              <small>可用灵魂晶魄 {crystals}　·　补修抵扣 {s.credit || 0}　·　首课免费</small>
            </section>}
            {tab === relic && <RelicPanel s={s}/>}
            {tab === quest && <Consequences s={s}/>}
            {tab === guide && <ChapterList s={s} tier={tier}/>}
            {tab === history && <>
              <section>
                <h3>已点亮 {learned.length} 个修习节点</h3>
                <div className="mf-controls">{learned.map(n => <button key={n.id} aria-pressed={n.id===selected} onClick={() => pick(n.id)}>{n.name}</button>)}</div>
                {selectedNode && <><p>{selectedNode.desc}</p><button onClick={() => jump(selectedNode.id)}>前往星图</button></>}
                {s.stage >= 8 && <p>已交付　{stages.slice(7,s.stage).map(v => v.short).join('、')}</p>}
              </section>
              {s.lastBattle && <section><h3>最近战报</h3><p>{s.lastBattle}</p></section>}
              {s.log.length ? s.log.map((line,i) => <p className="mf-log" key={i}>{line}</p>) : <p>尚无传承记录。</p>}
            </>}
            {!preview && tab !== guide && tab !== history && <>
              {list.length > 5 && <div className="mf-controls mf-search">
                <input placeholder="搜索任务、招式或师承" aria-label="搜索魔镰课业" value={text} onChange={e => search(e.target.value)}/>
                <label><input type="checkbox" checked={only} onChange={e => limit(e.target.checked)}/> 仅看可修</label>
              </div>}
              {!visible.length && !trial && (lit || tab !== entry) && <p>{text || only ? '没有符合条件的修习。' : !lit ? '完成初醒后再来查看。' : '暂无其他课业。'}</p>}
              {visible.map(a => <article key={a.id} className={a.lock ? 'mf-locked' : ''}>
                <div>
                  <h3>{a.title}</h3><p>{a.desc}</p>
                  {a.cost && <small>{a.cost}</small>}
                  {a.lock && <p className="mf-lock">{a.lock}</p>}
                </div>
                <button type="button" disabled={!!blocked || !!a.lock || !!trial} onClick={() => run(a)}>{a.trial ? '接取试炼' : a.danger ? '查看并确认' : '执行'}</button>
              </article>)}
            </>}
          </div>
        </div>
      </div>
    </div>
  </dialog>
}
