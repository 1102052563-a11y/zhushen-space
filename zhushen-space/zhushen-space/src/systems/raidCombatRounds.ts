import { useCharacters } from '../store/characterStore';
import { newLogId, useCombat, type BattleState, type CombatStatBlock, type Combatant } from '../store/combatStore';
import { useMp } from '../store/multiplayerStore';
import { advanceTurn, applyRaidStrike, buildCombatant, checkEnd, rollInitiative } from './combatEngine';
import { mpClient } from './mpClient';
import type { RaidBoss, RaidDungeon } from './raidBoss';
import type { RaidCombatContext } from './raidCombat';

export function applyRaidAffixes(block: CombatStatBlock, part: Combatant, affixes: string[]) {
  if (!block || !part) return;
  if (affixes.includes('enrage')) { block.patk = Math.round(block.patk * 1.3); block.matk = Math.round(block.matk * 1.3); }   // 狂暴：攻击叠加
  if (affixes.includes('tough')) { block.pdef = Math.round(block.pdef * 1.25); block.mdef = Math.round(block.mdef * 1.25); }  // 坚韧：减伤
  if (affixes.includes('shield')) { const add = Math.round((block.maxHp || 0) * 0.15); part.curShield = (part.curShield || 0) + add; part.maxShield = Math.max(part.maxShield || 0, part.curShield); }  // 护壁
  if (affixes.includes('regen')) { const heal = Math.round((block.maxHp || 0) * 0.1); part.curHp = Math.min(block.maxHp || part.curHp, part.curHp + heal); }  // 再生：换阶段回血
}

function raidLog(round: number, narration: string) { return { id: newLogId(), round, type: 'system' as const, text: '', narration, timestamp: Date.now() }; }

function addRaidMinions(nb: BattleState, boss: RaidBoss, n: number) {
  const a = boss.attrs;
  const matt = { str: Math.round(a.str * 0.4), agi: Math.round(a.agi * 0.6), con: Math.round(a.con * 0.3), int: Math.round(a.int * 0.4), cha: a.cha, luck: a.luck };
  for (let i = 0; i < n; i++) {
    const id = `ADD_${Date.now()}_${nb.order.length}`;
    const block = buildCombatant(id, 'enemy', { isTransient: true, name: `${boss.name}·爪牙`, attrs: matt, tier: boss.tier });
    nb.initialState[id] = block;
    nb.participants[id] = { id, side: 'enemy', initiative: rollInitiative(block), curHp: block.maxHp, curEp: block.maxEp, curShield: 0, maxShield: 0, status: [], cooldowns: {} };
    nb.order.push(id);
    nb.context.enemyTeam.push(id);
  }
  nb.log = [...nb.log, raidLog(nb.round, `👥 ${boss.name} 召唤了 ${n} 只爪牙助战！`)];
}

export function createRaidRounds({ raidRef, currentEncounterRef, finishBattle }: Pick<RaidCombatContext, 'raidRef' | 'currentEncounterRef' | 'finishBattle'>) {
  // 同步时只读快照。除非本轮有变化，不克隆战斗日志；新进度只写入下一份战斗。
  function activeRaid(battle: BattleState) {
    const snapshot = battle.active && battle.stage !== 'ended' ? battle.raid : undefined;
    raidRef.current = snapshot?.progress ?? null;
    currentEncounterRef.current = snapshot?.encounter ?? null;
    if (snapshot) {
      // 撤销或重新载入后，场外角色表与联机界面可能仍停在后一个阶段。
      const { progress, encounter } = snapshot;
      const skills = progress.boss.skillsByPhase[progress.phase] || [];
      const live = useCharacters.getState().characters.BOSS?.skills;
      if (!live || live.length !== skills.length || skills.some((s, i) => s.id !== live[i]?.id)) {
        useCharacters.setState(s => ({ characters: { ...s.characters, BOSS: { id: 'BOSS', skills, traits: [] } } }));
      }
      const mp = useMp.getState();
      const dj: RaidDungeon | null = mp.raidDungeon;
      if (mp.role === 'host' && mp.room?.roomId === progress.roomId && dj && dj.id === encounter?.dungeonId &&
          (dj.stage ?? 'ongoing') === 'ongoing' && progress.dread != null && progress.dread !== (dj.dread ?? 0)) {
        const restored = { ...dj, dread: progress.dread };
        mp._set({ raidDungeon: restored });
        try { mpClient.relay('raid_dungeon', restored); } catch (error) { console.warn('[Raid] 副本进度广播失败', error); }
      }
    }
    return snapshot;
  }

  // 阶段引擎：boss 血量跨阈值 → 进下一阶段（换技能组 + 叠词缀 + 台词）。返回 true=本轮已推进
  function checkRaidPhase(): boolean {
    const C = useCombat.getState(); const b = C.battle;
    const snapshot = activeRaid(b); if (!snapshot) return false;
    const raid = { ...snapshot.progress };
    const part = b.participants['BOSS']; const block = b.initialState['BOSS'];
    if (!part || !block || part.curHp <= 0) return false;
    const next = raid.boss.phases[raid.phase + 1];
    if (!next || part.curHp / (block.maxHp || 1) > next.threshold) return false;
    raid.phase += 1;
    try { useCharacters.setState((s) => ({ characters: { ...s.characters, BOSS: { id: 'BOSS', skills: raid.boss.skillsByPhase[raid.phase] || [], traits: [] } } })); } catch {}
    const nb = structuredClone(b);
    nb.raid = { ...snapshot, progress: raid };
    raidRef.current = raid;
    applyRaidAffixes(nb.initialState['BOSS'], nb.participants['BOSS'], raid.boss.affixes);
    nb.log = [...nb.log, { id: newLogId(), round: nb.round, type: 'system', text: '', narration: `${raid.boss.name} 进入${next.name}！${next.line}`, timestamp: Date.now() }];
    // 召唤：噩梦/深渊进入最终阶段时召唤爪牙助战
    if ((raid.boss.difficulty === 'nightmare' || raid.boss.difficulty === 'abyss') && raid.phase === raid.boss.phases.length - 1) {
      addRaidMinions(nb, raid.boss, raid.boss.difficulty === 'abyss' ? 2 : 1);
    }
    C.setBattle(nb);
    return true;
  }

  // 组队讨伐·每回合机制（host 侧、raid 专属、回合变化跑一次）：燃域群伤 + 点名(标记→下回合重击)
  function raidRoundTick(): boolean {
    const C = useCombat.getState(); const b = C.battle;
    const snapshot = activeRaid(b); if (!snapshot) return false;
    const raid = { ...snapshot.progress };
    if (b.round < 1 || raid.lastRound === b.round) return false;
    const bossPart = b.participants['BOSS']; if (!bossPart || bossPart.curHp <= 0) return false;
    raid.lastRound = b.round;
    const affixes = raid.boss.affixes;
    let nb: BattleState | undefined;
    const ensure = () => {
      if (!nb) {
        nb = structuredClone(b);
        nb.raid = { ...snapshot, progress: raid };
      }
      return nb;
    };
    // 韧性击破：本回合对 boss 造成的伤害削韧；削空→击破眩晕（全力输出窗口）
    const dealt = raid.boss.breakArmor || raid.boss.parts?.length
      ? bossPart.raidArmorDamage ?? 0
      : Math.max(0, (raid.bossHpMark ?? bossPart.curHp) - bossPart.curHp);
    raid.bossHpMark = bossPart.curHp;
    if (raid.boss.parts?.length) {
      // 多部位破坏（比阿基斯）：无敌期只扣当前部位护甲；破左翼/右翼各削攻、破心脏(末位)开破防窗口→重置重甲。与韧性互斥
      if (raid.partArmor == null) { raid.partIdx = 0; raid.partArmor = raid.boss.parts[0].armor; }
      if (raid.breakUntil != null && b.round >= raid.breakUntil) {   // 破防窗口到期 → 重置部位、重新护甲
        raid.breakUntil = undefined; raid.partIdx = 0; raid.partArmor = raid.boss.parts[0].armor;
        const x = ensure(); x.log = [...x.log, raidLog(b.round, `🛡 ${raid.boss.name} 重新护住要害——须重新破部位！`)];
      }
      const inBreak = raid.breakUntil != null && b.round < raid.breakUntil;
      if (!inBreak && dealt > 0) {
        raid.partArmor = Math.max(0, (raid.partArmor ?? 0) - dealt);
        const x = ensure();
        const part = raid.boss.parts[raid.partIdx ?? 0];
        if (raid.partArmor <= 0) {
          if (part?.atkCut) {   // 破翼 → 永久削攻
            const blk = x.initialState['BOSS']; if (blk) { blk.patk = Math.round((blk.patk || 0) * (1 - part.atkCut)); blk.matk = Math.round((blk.matk || 0) * (1 - part.atkCut)); }
            x.log = [...x.log, raidLog(b.round, `🦋 击破「${part.name}」！${raid.boss.name} 攻击大幅下降。`)];
          }
          raid.partIdx = (raid.partIdx ?? 0) + 1;
          if (raid.partIdx >= raid.boss.parts.length) {   // 心脏(末位)破 → 破防窗口
            raid.breakUntil = b.round + 2;
            x.log = [...x.log, raidLog(b.round, `💥 击破「心脏」！${raid.boss.name} 破防——2 回合全力输出！`)];
          } else {
            raid.partArmor = raid.boss.parts[raid.partIdx].armor;
            x.log = [...x.log, raidLog(b.round, `▶ 转为攻击「${raid.boss.parts[raid.partIdx].name}」。`)];
          }
        } else {
          x.log = [...x.log, raidLog(b.round, `🛡 攻击被「${part?.name}」格挡（部位护甲 ${Math.round(raid.partArmor)}）。`)];
        }
      }
      { const x = ensure(); const cur = x.participants['BOSS']; const st = (cur.status || []).filter((s) => s.name !== '部位护甲' && s.name !== '破防');   // 部位/破防 状态条 + 复用护甲条 UI
        const showBreak = raid.breakUntil != null && b.round < raid.breakUntil;
        const part = raid.boss.parts[raid.partIdx ?? 0];
        st.push(showBreak
          ? { id: `cs_brk_${b.round}`, name: '破防', emoji: '💥', tone: 'debuff', type: '减益', effect: '破防·可被伤害', startTurn: b.round, durationTurns: 1, addedAt: Date.now() }
          : { id: `cs_part_${b.round}`, name: '部位护甲', emoji: '🛡', tone: 'buff', type: '增益', effect: `无敌·破「${part?.name ?? '部位'}」`, startTurn: b.round, durationTurns: 1, addedAt: Date.now() });
        cur.status = st;
        cur.raidArmorDamage = showBreak ? undefined : 0;
        cur.coreArmor = Math.round(raid.partArmor || 0); cur.coreArmorMax = part?.armor || 1; cur.breaking = showBreak;
      }
    } else if (raid.boss.breakArmor) {
      // 破核破防（安图恩）：本体无敌→伤害先扣能量护甲→破甲后 2 回合破防窗口（可被伤害）→重新覆甲。与韧性击破互斥
      if (raid.armor == null) { raid.armorMax = raid.boss.breakArmor; raid.armor = raid.boss.breakArmor; }
      if (raid.breakUntil != null && b.round >= raid.breakUntil) {   // 破防窗口到期 → 重新覆甲
        raid.breakUntil = undefined; raid.armor = raid.armorMax;
        const x = ensure(); x.log = [...x.log, raidLog(b.round, `🛡 ${raid.boss.name} 重新覆上能量护甲——须再次破核才能伤到它！`)];
      }
      const inBreak = raid.breakUntil != null && b.round < raid.breakUntil;
      if (!inBreak && dealt > 0) {   // 无敌期只扣护甲，上一轮破防时造成的伤害不还原
        raid.armor = Math.max(0, (raid.armor ?? 0) - dealt);
        const x = ensure();
        if (raid.armor <= 0) {
          raid.breakUntil = b.round + 2;
          x.log = [...x.log, raidLog(b.round, `💥 能量核心击破！${raid.boss.name} 破防——2 回合全力输出窗口！`)];
        } else {
          x.log = [...x.log, raidLog(b.round, `🛡 攻击被能量护甲弹开（核心护甲 ${Math.round(raid.armor)}/${raid.armorMax}）。`)];
        }
      }
      { const x = ensure(); const cur = x.participants['BOSS']; const st = (cur.status || []).filter((s) => s.name !== '核心护甲' && s.name !== '破防');   // 护甲/破防 状态条（每回合刷新显示）
        const showBreak = raid.breakUntil != null && b.round < raid.breakUntil;
        st.push(showBreak
          ? { id: `cs_brk_${b.round}`, name: '破防', emoji: '💥', tone: 'debuff', type: '减益', effect: '破防·可被伤害', startTurn: b.round, durationTurns: 1, addedAt: Date.now() }
          : { id: `cs_arm_${b.round}`, name: '核心护甲', emoji: '🛡', tone: 'buff', type: '增益', effect: `无敌（护甲 ${Math.round(raid.armor || 0)}/${raid.armorMax}）`, startTurn: b.round, durationTurns: 1, addedAt: Date.now() });
        cur.status = st;
        cur.raidArmorDamage = showBreak ? undefined : 0;
        cur.coreArmor = Math.round(raid.armor || 0); cur.coreArmorMax = raid.armorMax; cur.breaking = showBreak;   // 喂 CombatPanel 渲染核心护甲条/破防态
      }
    } else if (raid.toughness != null) {
      raid.toughness -= dealt;
      if (raid.toughness <= 0 && !bossPart.status?.some((s) => s.combat?.cannotAct)) {
        const x = ensure();
        x.participants['BOSS'].status = [...(x.participants['BOSS'].status || []).filter((s) => s.name !== '眩晕'), { id: `cs_break_${Date.now()}`, name: '眩晕', emoji: '💫', tone: 'debuff', type: '减益', effect: '韧性击破·无法行动', startTurn: x.round, durationTurns: 1, addedAt: Date.now(), combat: { cannotAct: true } }];
        x.log = [...x.log, raidLog(x.round, `🟡 韧性击破！${raid.boss.name} 硬直倒地，陷入眩晕——全力输出！`)];
        raid.toughness = Math.round(raid.boss.maxHp * 0.22);
      }
    }
    const alivePlayers = (x: BattleState) => Object.keys(x.participants).filter((id) => x.initialState[id]?.side === 'player' && x.participants[id].curHp > 0 && !x.participants[id].left);
    // 恐惧值团灭计时（副本全局·贯穿各场战斗累积）：每回合涨，龙王/深阶段更快；满则团灭（判负·无额外惩罚）。击破子龙时回落见 finishBattle
    {
      const enc = currentEncounterRef.current;
      const dj: RaidDungeon | null = enc ? useMp.getState().raidDungeon : null;
      const mp = useMp.getState();
      if (enc && dj && enc.dungeonId === dj.id && mp.role === 'host' && mp.room?.roomId === raid.roomId && (dj.stage ?? 'ongoing') === 'ongoing') {
        const dmax = dj.dreadMax || 100;
        const mode = dj.dreadMode || 'wipe';   // wipe=巴卡尔·恐惧满团灭 / dot=安图恩·黑雾群毒不团灭
        const rate = enc.kind === 'boss' ? 5 + raid.phase * 2 : 3;   // 越深越快
        const dread = Math.min(dmax, (dj.dread || 0) + rate);
        raid.dread = dread;
        if (mode === 'wipe' && dread >= dmax) {   // 满则团灭：本场判负 + 副本失败 + 广播
          const failed: RaidDungeon = { ...dj, dread: dmax, stage: 'failed' };
          useMp.getState()._set({ raidDungeon: failed });
          try { mpClient.relay('raid_dungeon', failed); } catch { /* */ }
          const x = ensure();
          x.log = [...x.log, raidLog(x.round, `☠️ ${dj.dreadLabel || '恐惧之龙王槽'}已满——全军覆没！副本失败。`)];
          raidRef.current = raid;
          C.setBattle(x);
          void finishBattle('enemy');   // 强制判负（不清玩家血→不额外惩罚）
          return true;
        }
        const nextDj = { ...dj, dread };
        useMp.getState()._set({ raidDungeon: nextDj });
        try { mpClient.relay('raid_dungeon', nextDj); } catch { /* */ }
        if (mode === 'dot' && dread > 0) {   // 黑雾 DoT：按浓度对全队群伤（不团灭·纯消耗→逼速通/清子目标压制）
          const x = ensure();
          const dmg = Math.max(1, Math.round((raid.boss.attrs.int || 20) * 1.5 * (dread / dmax)));
          for (const id of alivePlayers(x)) x.participants[id].curHp = Math.max(0, x.participants[id].curHp - dmg);
          x.log = [...x.log, raidLog(x.round, `🌫 ${dj.dreadLabel || '黑雾'}侵蚀全队（浓度 ${Math.round(dread)}%），各损 ${dmg} 生命——速清子目标压制！`)];
        }
      }
    }
    // 燃域：每回合群伤
    if (affixes.includes('burn')) {
      const dmg = Math.max(1, Math.round((raid.boss.attrs.int || 20) * 1.2));
      const x = ensure();
      for (const id of alivePlayers(x)) x.participants[id].curHp = Math.max(0, x.participants[id].curHp - dmg);
      x.log = [...x.log, raidLog(x.round, `🔥 ${raid.boss.name} 的燃域灼烧全队，各损 ${dmg} 生命。`)];
    }
    // 点名：先结算上回合标记的重击，再每 2 回合标记新目标（下回合落下）
    if (raid.marked && b.round > raid.marked.round) {
      const x = ensure();
      const hit = applyRaidStrike(x, Math.max(1, Math.round((raid.boss.attrs.str || 20) * 2)));
      if (hit) {
        const p = x.participants[hit.id];
        const name = x.initialState[hit.id].name;
        const target = x.initialState[raid.marked.id].name;
        const intercept = hit.id === raid.marked.id ? `${name} 承受点名重击` : `${name} 替 ${target} 挡下点名重击`;
        const details = [intercept, hit.defending && '防御减半', `护盾吸收 ${hit.absorbed} 点`, `实际损失 ${hit.lost} 点生命${hit.note}`];
        if (currentEncounterRef.current?.encId === 'stun' && p.curHp > 0) {
          if (hit.lost === 0) details.push('未受伤，免于麻痹');
          else if (!p.status.some(s => s.combat?.cannotAct)) {
            p.status.push({ id: newLogId(), name: '麻痹', emoji: '⚡', tone: 'debuff', type: '减益', effect: '麻痹·无法行动', startTurn: x.round, durationTurns: 1, addedAt: Date.now(), combat: { cannotAct: true } });
            details.push(`${name} 麻痹 1 回合`);
          }
        }
        const text = details.filter(Boolean).join('，') + '。';
        x.log.push({ ...raidLog(x.round, '🎯 ' + text), text });
      }
      raid.marked = undefined;
    }
    if (!raid.marked && b.round % 2 === 1) {
      const x = ensure(); const ps = alivePlayers(x);
      if (ps.length) {
        const tid = ps[Math.floor(Math.random() * ps.length)];
        raid.marked = { id: tid, round: x.round };
        x.log.push(raidLog(x.round, `🎯 ${raid.boss.name} 锁定了 ${x.initialState[tid].name}，下轮重击。防御可减半，队友可用保护代挡，承伤者的剩余护盾生效。`));
      }
    }
    // 三龙差异化机制 + 龙王军团（副本专属·按当前 encounter 区分）
    const encId = currentEncounterRef.current?.encId;
    if (encId === 'ice' && b.round % 2 === 0) {   // 冰龙·寒霜冰封：定期冻结随机玩家（纯控制）
      const x = ensure(); const ps = alivePlayers(x).filter((id) => !x.participants[id].status?.some((s) => s.combat?.cannotAct));
      if (ps.length) { const tid = ps[Math.floor(Math.random() * ps.length)]; x.participants[tid].status = [...(x.participants[tid].status || []), { id: `cs_freeze_${Date.now()}`, name: '冻结', emoji: '❄️', tone: 'debuff', type: '减益', effect: '冰封·无法行动', startTurn: x.round, durationTurns: 1, addedAt: Date.now(), combat: { cannotAct: true } }]; x.log = [...x.log, raidLog(x.round, `❄️ 斯皮拉齐的寒霜冰封了 ${x.initialState[tid]?.name}，1 回合无法行动！`)]; }
    } else if (encId === 'poison') {   // 毒龙·剧毒叠层：每回合全队 DoT，层数递增（越拖越痛→速斩）
      raid.poison = (raid.poison || 0) + 1;
      const x = ensure(); const dmg = Math.max(1, Math.round((raid.boss.attrs.int || 20) * 0.5 * (raid.poison || 1)));
      for (const id of alivePlayers(x)) x.participants[id].curHp = Math.max(0, x.participants[id].curHp - dmg);
      x.log = [...x.log, raidLog(x.round, `🧪 斯卡萨的毒雾侵蚀全队（${raid.poison} 层中毒），各损 ${dmg} 生命——速斩！`)];
    } else if (encId === 'bakal' && b.round % 4 === 0) {   // 龙王·龙人军团：定期增援爪牙（上限 3·走现有 NPC 驱动行动）
      const x = ensure(); const live = Object.keys(x.participants).filter((id) => id.startsWith('ADD_') && x.participants[id].curHp > 0).length;
      if (live < 3) { addRaidMinions(x, raid.boss, 1); x.log = [...x.log, raidLog(x.round, '🐲 龙人军团增援登场——速清，别被夹击！')]; }
    }
    raidRef.current = raid;
    // 即使没有新日志，回合号、韧性或血量基准也可能已变化，撤销与刷新需要这份进度。
    if (!nb) {
      C.setBattle({ ...b, raid: { ...snapshot, progress: raid } });
      return true;
    }
    // 我方首位可能已被这一轮的燃域、点名等击倒，不能再等他输入或让他行动。
    const updated = ensure();
    const actor = updated.participants[updated.order[updated.turn]];
    const skip = (!actor || actor.left || actor.curHp <= 0) && !checkEnd(updated);
    C.setBattle(skip ? advanceTurn(updated, C.config.manualAllyControl) : updated);
    return true;
  }

  return { checkRaidPhase, raidRoundTick };
}
