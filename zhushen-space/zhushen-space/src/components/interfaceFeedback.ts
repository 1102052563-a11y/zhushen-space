// Bound to GameRuntime. Only visible rows animate. Closing the game cancels all pending frames.
type Target = Element | null | undefined
export function attachInterfaceFeedback() {
  const ctl = new AbortController()
  const { signal } = ctl
  const media = matchMedia('(prefers-reduced-motion:reduce)')
  const active = new Map<Element, Animation>()
  const waiting = new Map<string, number>()
  const clicks: Array<(target: Element) => void> = []
  const entries = new Map<string, () => void>()
  const onClick = (fn: (target: Element) => void) => clicks.push(fn)
  const onEntry = (label: string, fn: () => void) => entries.set(label, fn)
  const enabled = () => !signal.aborted && !media.matches && !document.hidden && typeof Element.prototype.animate === 'function'
  function listen<K extends keyof DocumentEventMap>(key: K, fn: (e: DocumentEventMap[K] & {target: Element}) => void) {
    document.addEventListener(key, e => {
      if (enabled() && e.target instanceof Element) fn(e as DocumentEventMap[K] & {target: Element})
    }, {capture: true, signal})
  }
  function play(el: Target, keys: Keyframe[],duration=200,delay=0){
    if(!enabled()||!el?.isConnected||!el.getClientRects().length)return
    active.get(el)?.cancel()
    const a=el.animate(keys,{duration,delay,easing:'cubic-bezier(.18,.78,.22,1)',id:'lh:foreground',fill:'backwards'})
    active.set(el,a)
    const clear=()=>{if(active.get(el)===a)active.delete(el)}
    a.finished.then(clear,clear)
  }
  function after(key: string, read: () => unknown,timeout=0){
    if(!enabled())return
    if(waiting.has(key))cancelAnimationFrame(waiting.get(key)!)
    const end=performance.now()+timeout
    const step=()=>{waiting.delete(key);if(enabled()&&read()===false&&performance.now()<end)waiting.set(key,requestAnimationFrame(step))}
    waiting.set(key,requestAnimationFrame(step))
  }
  function stop(){
    for(const a of active.values())a.cancel()
    for(const f of waiting.values())cancelAnimationFrame(f)
    active.clear();waiting.clear()
  }
  const reveal=(el: Target,x=0,y=4,duration=205,delay=0)=>play(el,[{translate:x+'px '+y+'px',opacity:.50},{translate:'0 0',opacity:1}],duration,delay)
  const pulse=(el: Target)=>play(el,[{opacity:.62,scale:'.95'},{scale:'1.065',opacity:1,offset:.54},{scale:'1',opacity:1}],232)
  const accept=(btn: Target)=>{
    const label=btn?.querySelector('.gn-label,:scope>span:nth-child(2).truncate')?.textContent?.trim()
    if(label)entries.get(label)?.()
  }
  const palette='[data-sheet=CommandPalette]'
  listen('keydown',e=>{
    if(!enabled()||e.key!=='Enter'||e.repeat||e.isComposing||e.keyCode===229)return
    if(e.target.matches(palette+' input'))accept(e.target.closest(palette)?.querySelector('[data-cur="1"]'))
  })
  clicks.push(target=>accept(target.closest('.gn-item,'+palette+' button[data-cur]')))

  // 主界面与功能导航
  {
    const one=(s: string,p: ParentNode | null | undefined=document)=>p?.querySelector(s)
    const current=(p: ParentNode | null | undefined)=>one('[data-cur="1"]',p)
    const cmd='[data-sheet=CommandPalette]'
    function locate(btn: Element){
      if(btn.matches('.gn-item')){
        play(one('.nav-ico',btn),[{scale:'.92'},{scale:'1.075',offset:.52},{scale:'1'}],210)
      }
    }
    listen('pointerover',e=>{
      if(e.pointerType!=='mouse'||!enabled())return
      const btn=e.target.closest?.('.gn-item')
      if(btn&&!(e.relatedTarget instanceof Node && btn.contains(e.relatedTarget)))locate(btn)
    })
    listen('focusin',e=>{
      if(!enabled()||!e.target.matches(':focus-visible'))return
      if(e.target.matches('.gn-item'))locate(e.target)
      if(e.target.matches('.action-composer textarea'))pulse(one('.action-composer [data-action="send"] svg'))
    })
    listen('change',e=>{
      if(!e.target.matches('.gn-jump select'))return
      if (!(e.target instanceof HTMLSelectElement)) return
      const i=e.target.value
      after('jump',()=>{
        const heading=one('#nav-section-'+i)
        if(!heading||document.activeElement!==heading)return false
        pulse(one('.gn-count',heading))
        const list=heading.nextElementSibling
        if(list)Array.from(list.querySelectorAll('.nav-ico')).slice(0,8).forEach((ico,i)=>reveal(ico,-5,0,202,i*15))
      },380)
    })
    function find(){
      after('select',()=>{
        const el=one(cmd)
        if(!el)return false
        const result=current(el)
        if(result)pulse(one('.fine-glyph>svg',result))
        reveal(one(':scope>div:last-child>span:last-child',el),0,3,184)
      },230)
    }
    listen('input',e=>{if(!(e instanceof InputEvent && e.isComposing)&&e.target.matches(cmd+' input'))find()})
    listen('keydown',e=>{
      if(e.isComposing||e.repeat)return
      if(e.key.toLowerCase()==='k'&&(e.ctrlKey||e.metaKey)&&!one(cmd))find()
      if(e.target.matches(cmd+' input')&&/^Arrow(Up|Down)$/.test(e.key)){
        after('cursor',()=>pulse(one('.fine-glyph>svg',current(one(cmd)))))
      }
    })
    onClick(target=>{
      const b=target.closest('button')
      if(!b)return
      if(b.matches('[aria-label=命令面板],button.gn-jump'))find()
      if(b.matches('.op-choice[data-command=back]')){
        after('game',()=>{
          const h=one('.game-clock .hdr-time')
          if(!h)return false
          reveal(h,0,-4,210)
          reveal(one('.game-clock .hdr-source b'),-3,0,208,55)
          const shelf=document.querySelectorAll('.quick-shelf>button>b')
          shelf.forEach((n,i)=>reveal(n,0,3,188,82+i*29))
        },650)
      }else if(b.matches('.op-controls button')&&b.closest('.zs-launch[data-motion=film]')){
        after('film',()=>pulse(one('svg',b)))
      }else if(b.matches('.game-clock')){
        after('theme',()=>{const sel=one('.realm-picker[open] [aria-pressed=true]'); if(!sel)return false; reveal(sel,0,4,210)},270)
      }else if(b.matches('.realm-picker button[aria-pressed=false]')){
        after('pick-skin',()=>pulse(one('svg,strong',b)))
      }else if(b.matches('.quick-shelf>button')){
        after('shelf',()=>{
          if(b.getAttribute('aria-expanded')!=='true')return
          pulse(one('b',b))
          const cards=b.parentElement!.querySelectorAll('.onscene-scroll>[tabindex="0"]')
          Array.from(cards).slice(0,4).forEach((card,i)=>reveal(card,-5,0,207,i*32))
        })
      }else if(b.matches('.gn-heading')){
        after('count',()=>pulse(one('.gn-count',b)))
      }else if(b.matches('button[aria-controls=game-menu][aria-expanded=false]')){
        after('drawer',()=>{
          const root=one('.gn-menu .gn-scroll')
          if(!root)return false
          const rect=root.getBoundingClientRect()
          const headings=Array.from(root.querySelectorAll('.gn-heading')).filter(el=>{const b=el.getBoundingClientRect();return b.bottom>rect.top&&b.top<rect.bottom})
          headings.forEach((el,i)=>play(one('.gn-rule',el),[{scale:'.18 1',opacity:.3},{scale:'1 1',opacity:1}],257,40+i*28))
        },500)
      }
    })
  }


  // 只跟随操作后的选中状态。任务与 NPC 内容已有专门的入场动画。
  const tabGroup = '.sv-sidebar nav,.gen-filters,.gen-list,.atlas-tabs,.pref-nav,.sm-tabs,.pc-tabs,.nr-pages,.nd-tabs,.aps-tabs,.path-tabs'
  const selected = '[aria-pressed=true],[aria-selected=true],[aria-current=page]'
  onClick(target => {
    const button = target.closest('button:enabled')
    if (!button) return
    if (button.matches('.action-composer > button')) {
      const icon = button.querySelector('svg')
      if (button.getAttribute('data-action') === 'send') {
        play(icon, [{translate:'0 0'}, {translate:'3px -3px', opacity:.1, offset:.42},
          {translate:'-3px 3px', opacity:0, offset:.43}, {translate:'0 0', opacity:1}], 245)
      } else if (button.ariaLabel === '随机邂逅') {
        play(icon, [{rotate:'-22deg'}, {rotate:'16deg', offset:.5}, {rotate:'0deg'}], 260)
      } else if (button.ariaLabel === '推进剧情') {
        play(icon, [{translate:'0 0'}, {translate:'2px 0', offset:.55}, {translate:'0 0'}], 180)
      }
      return
    }
    const group = button.closest(tabGroup)
    if (!group || button.matches(selected)) return
    after('control-tab', () => {
      if (!button.isConnected || !button.matches(selected)) return
      play(button.querySelector('svg'), [{scale:'.85', opacity:.66}, {scale:'1.06', offset:.65}, {scale:'1', opacity:1}], 215)
      if (group.matches('.sv-sidebar nav')) {
        reveal(group.closest('.sv-panel')?.querySelector('.sv-bar h3,.sv-scroll h3'), 0, 3, 180)
      } else if (group.matches('.gen-list,.gen-filters')) {
        reveal(group.closest('.gen-frame')?.querySelector('.gen-name,.gen-none'), 0, 3, 180)
      } else if (group.matches('.pc-tabs')) {
        reveal(group.nextElementSibling?.firstElementChild, 0, 3, 180)
      }
    })
  })

  // 任务
  {
    const panel='.atlas-misc'
    function enter(sheet: Element,direction=0){
      const body=sheet.querySelector('.atlas-tabs')?.nextElementSibling
      if(!body)return false
      const box=body.getBoundingClientRect()
      let index=0
      for(const item of body.children){
        const r=item.getBoundingClientRect()
        if(r.top>=box.bottom||index>=6)break
        if(!r.height||r.bottom<=box.top)continue
        const delay=index++*23
        reveal(item,direction*7,direction?0:5,204,delay)
        for(const meter of item.querySelectorAll('[data-q-meter=done],[data-q-meter=active]')){
          play(meter,[{transform:'scaleX(.05)',opacity:.52},{transform:'scaleX(1)',opacity:1}],235,60+delay)
        }
        const active=item.querySelector('[data-q-step=active]')
        if(active)reveal(active,-5,0,185,95+delay)
      }
      return true
    }
    onEntry('任务',()=>after('q-open',()=>{
      const root=document.querySelector(panel)
      return root?enter(root):false
    },800))
    onClick(el=>{
      const btn=el.closest('button')
      if(!btn)return
      if(btn.matches('.turn-strip>button[aria-expanded]')){
        after('q-shortcuts',()=>{
          if(btn.getAttribute('aria-expanded')!=='true')return
          const row=document.querySelector('.atlas-world-shortcuts>div')
          if(!row)return false
          Array.from(row.querySelectorAll(':scope>button')).slice(0,5).forEach((b,i)=>reveal(b,-5,0,185,i*24))
        },400)
        return
      }
      const sheet=btn.closest(panel)
      if(!sheet)return
      if(btn.matches('.atlas-tabs button[aria-pressed=false]')){
        const tabs=Array.from(btn.parentElement!.querySelectorAll('[aria-pressed]'))
        const prev=tabs.findIndex(t=>t.getAttribute('aria-pressed')==='true')
        const sign=tabs.indexOf(btn)>prev?1:-1
        after('q-tab',()=>{
          if(btn.getAttribute('aria-pressed')!=='true')return false
          enter(sheet,sign)
        },250)
      }else if(btn.matches('.atlas-task-heading button[title*=锁定]')){
        const state=btn.title
        after('q-lock',()=>{
          if(btn.title===state)return false
          pulse(btn)
          reveal(btn.closest('.atlas-task-heading')?.querySelector('.atlas-task-title'),-3,0,185)
        },220)
      }else if(btn.matches('.atlas-task-heading button[title=编辑任务]')){
        after('q-editor',()=>{
          const heading=document.querySelector('[data-sheet=Misc]:not(.atlas-misc) [data-sheet-title]')
          if(!heading)return false
          reveal(heading,-5,0,182)
        },340)
      }else if(btn.textContent?.includes('查看真相')){
        after('q-truth',()=>{if(btn.textContent?.includes('收起真相'))reveal(btn.nextElementSibling,0,-4,190)})
      }
    })
  }

  // NPC
  {
    const one=(root: ParentNode | null | undefined, selector: string)=>root?.querySelector(selector)
    function track(root: Target, delay=0){
      const bar=one(root,'.nr-track i')
      if(bar)play(bar,[{transform:'scaleX(.12)'},{transform:'scaleX(1)'}],270,delay)
    }
    function roster(frame: Element, x: number){
      const list=one(frame,'.nr-body')
      if(!list)return
      const box=list.getBoundingClientRect()
      let n=0
      for(const card of list.querySelectorAll('.nr-card,.nr-empty')){
        const r=card.getBoundingClientRect()
        if(r.top>=box.bottom||n>=6)break
        if(r.bottom<=box.top)continue
        reveal(card,x,x?0:4,185,n*24)
        track(card,36+n*24)
        n++
      }
    }
    function identity(frame: Element, dir: number){
      reveal(one(frame,'.nd-identity'),dir*7,0,196)
      reveal(one(frame,'.nd-avatar'),dir*5,0,183)
      track(one(frame,'.nd-header'),50)
      reveal(one(frame,'.nd-page'),dir*5,0,202,28)
    }
    onEntry('NPC',()=>after('npc:enter',()=>{
      const frame=document.querySelector('.npc-roster .nr-frame')
      if(!frame)return false
      roster(frame,0)
    },600))
    function showPerson(){
      after('npc:open',()=>{
        const sheet=document.querySelector('.npc-sheet .nd-frame')
        if(!sheet)return false
        identity(sheet,1)
      },520)
    }
    listen('keydown',event=>{
      if(event.key==='Enter'&&!event.repeat&&!event.isComposing&&event.target.matches('.onscene-scroll>[tabindex="0"]'))showPerson()
    })
    onClick(target=>{
      const control=target.closest('button,summary')
      if(!control){
        if(target.closest('.onscene-scroll>[tabindex="0"]')&&!target.closest('img,input'))showPerson()
        return
      }
      const frame=control.closest('.nr-frame,.nd-frame')
      if(!frame)return
      if(control.matches('.nr-profile')){
        showPerson()
      }else if(control.matches('.nr-pages button,.nr-tags button,.nr-dead,.nr-empty .nr-action,.nr-query button')){
        const group=control.closest('.nr-pages,.nr-tags')
        const from=one(group,'[aria-pressed=true]')
        if(from===control)return
        const dir=from?(from.compareDocumentPosition(control)&4?1:-1):0
        after('npc:list',()=>{
          roster(frame,dir*5)
          const count=one(control,'span')
          if(count)pulse(count)
        })
      }else if(control.matches('.nr-card-tools button[aria-pressed]')){
        const before=control.ariaPressed
        after('npc:friend',()=>{if(control.ariaPressed!==before)pulse(one(control,'svg'))})
      }else if(control.matches('.nd-nav button,.nd-avatar,.nd-overview .nr-action')){
        const page=one(frame,'.nd-page')
        const prev=one(frame,'.nd-nav button[aria-pressed=true]')
        if(prev===control)return
        const sign=prev&&(prev.compareDocumentPosition(control)&2)?-1:1
        after('npc:section',()=>{
          const next=one(frame,'.nd-page')
          if(!next||next===page)return
          const mobile=matchMedia('(max-width:800px)').matches
          reveal(next,mobile?sign*6:0,mobile?0:sign*5,197)
          const icon=one(frame,'.nd-nav button[aria-pressed=true] svg')
          if(icon)pulse(icon)
        })
      }else if(control.matches('.nd-voice summary')){
        after('npc:voice',()=>{
          if(control.parentElement?.matches('details[open]'))reveal(control.nextElementSibling,0,-4,180)
        })
      }else if(control.matches('.nd-switch button')){
        after('npc:identity',()=>identity(frame,control.matches(':first-child')?-1:1))
      }
    })
    listen('change',event=>{
      const select=event.target
      if(select instanceof HTMLSelectElement && select.matches('.nd-switch select')){
        const frame=select.closest('.nd-frame')
        after('npc:identity',()=>{if(frame?.isConnected)identity(frame,1)})
      }
    })
  }

  listen('click', e => { for(const cb of clicks) cb(e.target) })
  document.addEventListener('visibilitychange',stop,{signal})
  media.addEventListener('change',stop,{signal})
  return () => { ctl.abort(); stop() }
}
