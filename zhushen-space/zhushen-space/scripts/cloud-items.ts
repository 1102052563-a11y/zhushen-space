import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseOutfitPack } from '../src/systems/outfitPack';

function read(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

// 只使用已复制到网页构建目录的公开数据。名称和用户输入不会进入文件路径。
function item(dir: string, body: string) {
  const id = createHash('sha256').update(body).digest('hex').slice(0, 32);
  writeFileSync(join(dir, id + '.json'), body);
  return { id, bytes: Buffer.byteLength(body) };
}

function worlds(dir: string) {
  const manifest = join(dir, 'manifest.json');
  if (!existsSync(manifest)) return 0;
  const meta = read(manifest);
  const target = join(dir, 'items');
  mkdirSync(target, { recursive: true });
  let count = 0;
  for (let i = 0; i < meta.shards; i++) {
    const file = join(dir, 's' + i + '.json');
    if (!existsSync(file)) continue;
    for (const [name, rec] of Object.entries(read(file))) {
      if (!Object.hasOwn(meta.worlds, name) || meta.worlds[name].s !== i) throw Error('世界详情索引错误 ' + i);
      meta.worlds[name].item = item(target, JSON.stringify({ [name]: rec })).id;
      count++;
    }
  }
  if (count !== Object.keys(meta.worlds).length) throw Error('世界详情缺少分片');
  writeFileSync(manifest, JSON.stringify(meta));
  return count;
}

function outfits(dir: string) {
  const manifest = join(dir, 'manifest.json');
  if (!existsSync(manifest)) return 0;
  const target = join(dir, 'items');
  mkdirSync(target, { recursive: true });
  let count = 0;
  const index = read(manifest).map((pack: { id: string; name: string; shards: string[]; count: number }) => {
    const keys = new Set<string>();
    const items = pack.shards.flatMap(shard => {
      if (!/^[\w-]+\.json$/.test(shard)) throw Error('成衣分片名称无效');
      const source = read(join(dir, shard));
      if (source.charName !== pack.name) throw Error('成衣来源不匹配');
      return source.outfits.map((record: { id?: string }, i: number) => {
        const outfit = { ...record, id: String(record.id ?? '').trim() || 'idx' + i };
        const body = JSON.stringify({ type: source.type, charName: pack.name, outfits: [outfit] });
        const { key, name, tags } = parseOutfitPack(body).outfits[0];
        if (keys.has(key)) throw Error('成衣标识重复 ' + key);
        keys.add(key);
        return { ...item(target, body), key, name, tags };
      });
    });
    if (items.length !== pack.count) throw Error('成衣数量不匹配 ' + pack.id);
    count += items.length;
    return { id: pack.id, name: pack.name, items };
  });
  writeFileSync(join(target, 'index.json'), JSON.stringify(index));
  return count;
}

// 只写入 Cloudflare Pages 的网页产物。旧版整包和旧客户端下载的分片保持原样。
export function buildCloudItems(webDir: string) {
  return { worlds: worlds(join(webDir, 'worlddetail')), outfits: outfits(join(webDir, 'outfit-packs')) };
}
