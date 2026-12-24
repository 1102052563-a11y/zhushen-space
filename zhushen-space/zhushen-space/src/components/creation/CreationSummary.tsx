import { ATTRS, type CreationData } from '../../systems/characterCreation';
import { formatCreationTalent } from '../../systems/creationTalent';

function names(entries: unknown[] | undefined, fallback: string) {
  return entries?.map(entry => entry && typeof entry === 'object' && 'name' in entry && typeof entry.name === 'string'
    ? entry.name : fallback).join('、') || '（无）';
}

export default function CreationSummary({ data, used }: { data: CreationData; used: number }) {
  const rows: [string, string][] = [
    ['游戏难度', data.difficulty + '（' + data.points + ' 属性点）'],
    ['所属乐园', data.paradise],
    ['原著路线', data.canonRoute ? '开启 · 首站海贼王·哥亚王都，苏晓同行' : '关闭 · 自由选择世界'],
    ['姓名', data.name],
    ['年龄', data.age],
    ['性别', data.gender],
    ['种族', data.race],
    ['种族详情', data.raceDetail],
    ['性格', data.personality],
    ['性格描述', data.personalityDetail],
    ['主角背景', data.prevProfession],
    ['基底外观', data.appearance],
    ['契约者ID', data.contractId || '随机分配'],
    ['六维属性', ATTRS.map(a => a.label + data.attrs[a.key]).join(' / ') + '（已用 ' + used + '/' + data.points + '）'],
    ['天赋', formatCreationTalent(data) || '（无）'],
    ['携带物品', names(data.startItems, '物品')],
    ['随行人物', names(data.companions, '随从')],
  ];
  return <div className="mx-auto max-w-2xl space-y-4">
    {used < data.points && <p className="rounded-lg border border-gold/30 bg-gold/5 px-3 py-2.5 text-sm text-gold">
      还有 {data.points - used} 点未分配。可返回修改，也可按当前属性进入乐园。
    </p>}
    <dl className="divide-y divide-edge rounded-xl border border-edge bg-panel px-3 sm:px-5">
      {rows.map(([key, value]) => <div className="grid grid-cols-[5rem_minmax(0,1fr)] sm:grid-cols-[7rem_minmax(0,1fr)] gap-2 py-3" key={key}>
        <dt className="text-[13px] leading-relaxed text-dim">{key}</dt>
        <dd className="text-sm leading-relaxed text-slate-100 whitespace-pre-line [overflow-wrap:anywhere]">{value || '—'}</dd>
      </div>)}
    </dl>
  </div>;
}
