import type { Selection, Route } from '../storyMemory/storyIndex';
import type { StoryConfig, StoryMemory, StorySummary } from '../storyMemory/types';
import type { Evidence, Scene } from './types';
import { currentRecord, past, turningPoint } from './core';

const normal = (text: string) => text.toLowerCase().replace(/[\s·《》「」【】]/gu, '');
const vague = /^(?:自己|事情|东西|什么|当时|那个|那件|那位|上次|当初|现在|记得|回忆|回想|继续|之前|后来|还是|已经|没有|怎么|一下|到底|原来|时候|留在|最后|这次|再次|曾经|是谁|先前|进行|还有|行动|发生|以前|以及|后续|交易|房间|专属|结算|剧情)$/;
const follows = /接着|再想|追问|后来|那[桩笔件张位场次个人份把支条枚]|当时|[他她它](?!人|方)|继续|上回/;
const ended = /兑[现清]|核销|收回|已[付清还]|偿清|划名|拒绝|谈崩|决裂|取消|解[约除]|[报作]废|归还|告终|和解|了结|验收通过/;
const closing = /后来|结果|最终|最后|进展|现状|还欠|兑现|收尾|谈拢|下落/;
const earlier = /初[来见入]|最初|第一[笔次天回]|第一次|起初|当初|最早|来历/;
export function cues(input: string) {
  const tokens = new Set<string>();
  for (const m of normal(input).match(/[\p{Script=Han}]+|[a-z0-9_]{2,}/gu) ?? []) {
    if (tokens.size >= 64) break;
    if (/^[a-z0-9_]/.test(m)) { tokens.add(m); continue; }
    for (let i = 0; i < m.length - 1 && tokens.size < 64; i++) {
      const pair = m.slice(i,i+2);
      if (!vague.test(pair) && !/[我你他她它的了么着吗呢啊到再把那这不与别和只里地得给由]/.test(pair)) tokens.add(pair);
    }
  }
  return [...tokens];
}

interface Hit { row: StorySummary; score: number; explicit: boolean; hits: string[] }
function rank(scene: Scene, rows: StorySummary[], hero: string) {
  const input = normal(scene.input), previous = normal(scene.recent.slice(-900));
  const following = follows.test(input), historical = past.test(input);
  const terms = cues(input);
  const mapped = rows.map(row => ({ row, body:normal(row.title + ' ' + row.text) }));
  // Count documents, not occurrences. A recurring protagonist or location should not
  // outweigh an uncommon object, its original owner or a later change in its status.
  const frequency = new Map(terms.map(t=>[t, mapped.reduce((n,r)=>n+Number(r.body.includes(t)),0)]));
  const result: Hit[] = [];
  for (const {row,body} of mapped) {
    const names = [...row.characters,...row.items,...(row.legacyFact?.keywords ?? [])]
      .filter(name => name !== hero && name.length > 1 && !/^(?:主角|自己|所有人|同伴)$/.test(name)).map(normal);
    const exact = names.filter(n => input.includes(n));
    const continued = following && names.some(n=>previous.includes(n));
    const hits = terms.filter(t=>body.includes(t));
    const label = normal(row.title);
    const title = !!label && input.includes(label);
    const local = !row.world || row.world === scene.world;
    const explicit = title || exact.length > 0 || (!!row.world && input.includes(normal(row.world)));
    if (!local && !historical && !explicit) continue;
    if (scene.fighting && !explicit && !hits.length) continue;
    if (!explicit && !hits.length && !continued) continue;
    if (!explicit && !historical && !continued && hits.length < 2 && !row.pinned) continue;
    const score = (row.pinned ? 62 : 0) + (title ? 96 : 0) + Math.min(2,exact.length)*27 +
      (continued ? 10 : 0) + (local ? 5 : 0) + (turningPoint.test(body) ? 3 : 0) +
      (closing.test(input) && ended.test(body) ? 12 : 0) +
      hits.reduce((n,t)=>n+Math.min(19,5+4*Math.log2((rows.length+1)/(frequency.get(t)!+1)))+(label.includes(t)?5:0),0);
    result.push({row,score,explicit,hits});
  }
  return result.sort((a,b)=> b.score-a.score || (earlier.test(input) ? a.row.from-b.row.from : b.row.to-a.row.to));
}

export function recallLinks(scene: Scene, story: StoryMemory, cfg: StoryConfig, original: Selection, route: Route, hero: string) {
  const selected = {...original};
  const names = new Set<string>();
  const matched = new Set<string>();
  const actors = new Set<string>();
  const items = new Set<string>();
  for (const [group,list,max] of [['smallSummaries', story.small, cfg.maxSmall],
    ['largeSummaries',story.large,cfg.maxLarge]] as const) {
    if (!max) { selected[group] = []; continue; }
    const records = list.filter(r=>currentRecord(r,scene.turn));
    const byId = new Map(records.map(row=>[row.id,row]));
    const previous = original[group].filter(id=>byId.has(id));
    const rows = rank(scene,records,hero);
    const best = rows[0];
    const chosen = new Set<string>();
    const cap = scene.fighting ? Math.min(1,max) : max;
    // Keep the model's leading suggestion if an explicit AI route was used.
    if (route === 'ai' && previous.length && !best?.row.pinned) chosen.add(previous[0]);
    if (best && (best.explicit || best.hits.length || best.row.pinned)) {
      chosen.add(best.row.id);
      // A promise and its resolution may be dozens of turns apart. Pair them by a
      // shared subject and object/event, never merely because both include the hero.
      if (cap > 1 && (past.test(scene.input) || closing.test(scene.input))) {
        const subjects = best.row.characters.filter(n=>n !== hero && n.length > 1);
        const other = rows.filter(r=>r.row.id !== best.row.id &&
          (r.hits.some(t=>best.hits.includes(t)) || r.explicit) &&
          (r.row.characters.some(n=>subjects.includes(n)) || r.row.items.some(n=>best.row.items.includes(n))));
        const pair = other.find(r=>ended.test(r.row.text) && r.row.to > best.row.to) ?? other[0];
        if (pair) chosen.add(pair.row.id);
      }
      for (const r of rows) if (r.explicit || r.row.pinned || r.score >= Math.max(18,best.score*.36)) chosen.add(r.row.id);
    }
    for (const id of previous) chosen.add(id);
    const picks = [...chosen].slice(0,cap);
    selected[group] = picks;
    for (const r of rows) {
      if (!picks.includes(r.row.id)) continue;
      matched.add(r.row.id);
      for (const n of r.row.characters) {
        if (n===hero || n.length < 2) continue;
        if (scene.input.includes(n) || (r === best && r.row.text.includes(n) && (past.test(scene.input) || follows.test(scene.input)))) names.add(n);
        if (scene.input.includes(n)) actors.add(n);
      }
      for (const n of r.row.items) if (scene.input.includes(n)) items.add(n);
    }
  }
  return {selected,names,matched,actors,items};
}

// Existing hero deeds are a durable fallback between summaries. Never mine unfiltered chat,
// unconfirmed actions or an NPC's private notes to reconstruct facts.
export function deedEvidence(scene: Scene, deeds: readonly {description:string;location?:string;time?:string}[], names: Set<string>): Evidence[] {
  if (scene.fighting || !past.test(scene.input) && !turningPoint.test(scene.input)) return [];
  const words = cues(scene.input);
  const result: Evidence[] = [];
  for (let i=deeds.length-1;i>=0;i--) {
    const d=deeds[i];
    if (!d?.description || !/【重要】/.test(d.description) && !turningPoint.test(d.description)) continue;
    for (const text of d.description.replace(/^【重要】/,'').split(/(?<=[。！？])/u)) {
      const exact = [...names].some(n=>scene.input.includes(n) && text.includes(n));
      const hits = words.filter(w=>text.includes(w) || d.location?.includes(w));
      if (hits.length < 2 && !exact) continue;
      if (d.time && scene.world && !d.time.includes(scene.world) && !past.test(scene.input)) continue;
      result.push({scope:'recall', source:'经历' + (i+1), score:Math.min(92, 49+hits.length*7+(exact?14:0)),
        text:[d.time,d.location,text].filter(Boolean).join(' · ')});
    }
  }
  return result.sort((a,b)=>b.score-a.score).slice(0,2);
}
