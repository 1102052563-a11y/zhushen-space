import type { AgentHistorySource } from './agentTypes';
import { WINDOW_SIZE } from '../messageWindow';

// 一个桶 4096 位，通常一楼一桶。超过 16384 楼时相邻楼共用，整张表最多 8 MiB。
// 每次重新打开历史都会得到新的 source。主代理与子代理共享本次会话，检查点不保存索引。
const WORDS = 128;
const MAX_BUCKETS = 16384;
const sessions = new WeakMap<AgentHistorySource, AgentSearchIndex>();

export function agentSearchIndex(source?: AgentHistorySource) {
  if (!source?.length) return;
  let index = sessions.get(source);
  if (!index) {
    index = new AgentSearchIndex(source.length);
    sessions.set(source, index);
  }
  return index;
}

// 使用与 String.indexOf 相同的 UTF-16 单位。单字、相邻双字各取两个位，
// 包括代理对的两半，避免单字、表情、组合字符等短查询漏报。
function hash(value: number) {
  return Math.imul(value ^ (value >>> 16), 0x9e3779b1);
}

function add(bits: Uint32Array, base: number, key: number) {
  bits[base + ((key >>> 5) & (WORDS - 1))] |= 1 << (key & 31);
  bits[base + (key >>> 25)] |= 1 << ((key >>> 20) & 31);
}

function has(bits: Uint32Array, base: number, key: number) {
  return (bits[base + ((key >>> 5) & (WORDS - 1))] & (1 << (key & 31))) !== 0 &&
    (bits[base + (key >>> 25)] & (1 << ((key >>> 20) & 31))) !== 0;
}

class AgentSearchIndex {
  private readonly stride: number;
  private readonly bits: Uint32Array;
  private covered = 0;

  constructor(private readonly length: number) {
    this.stride = Math.ceil(length / MAX_BUCKETS);
    this.bits = new Uint32Array(Math.ceil(length / this.stride) * WORDS);
  }

  // 仅在收到并处理完一楼后推进连续前缀。并发搜索可重复读同一页，失败或取消后
  // 尚未处理的楼层始终算候选。文本已经过本回合的提示词正则并做了小写转换。
  remember(index: number, text: string) {
    if (index !== this.covered) return;
    const base = Math.floor(index / this.stride) * WORDS;
    for (let i = 0; i < text.length; i++) {
      const unit = text.charCodeAt(i);
      add(this.bits, base, hash(unit));
      if (i) add(this.bits, base, hash((text.charCodeAt(i - 1) << 16) | unit));
    }
    this.covered++;
  }

  private candidate(index: number, terms: readonly string[]) {
    if (index >= this.covered || terms.length > 32) return true;
    const base = Math.floor(index / this.stride) * WORDS;
    // 长查询只拿前几个字筛选，避免在每一楼遍历超长参数。命中位图还要读原文核实。
    return terms.some(term => {
      for (let i = 0; i < Math.min(term.length, 8); i++) {
        const unit = term.charCodeAt(i);
        if (!has(this.bits, base, hash(unit)) ||
            (i && !has(this.bits, base, hash((term.charCodeAt(i - 1) << 16) | unit)))) return false;
      }
      return true;
    });
  }

  // 用一次 IPC 取相邻候选，去掉页首尾确定无关的楼。实际返回的页可能因字节限制更短。
  next(start: number, terms: readonly string[]) {
    while (start < this.length && !this.candidate(start, terms)) start++;
    if (start === this.length) return;
    let end = Math.min(this.length, start + WINDOW_SIZE);
    while (end > start + 1 && !this.candidate(end - 1, terms)) end--;
    return { start, limit: end - start };
  }
}
