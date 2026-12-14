// 仅用于独立验收客户端。生成旧版数据库或只读核验升级后的测试档。
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const [operation, identifier] = process.argv.slice(2);
assert.ok(['seed', 'check', 'check-legacy', 'check-restored'].includes(operation));
assert.match(identifier ?? '', /^app\.zhushen\.lunhui\.soak[0-9a-f]{16}$/);
const root = join(process.env.LOCALAPPDATA, identifier);
const count = 10000;
const media = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const image = Buffer.from(media.split(',')[1], 'base64');
const hash = createHash('sha256').update(image).digest('hex');
const fixture = 'slot_accept_legacy';
const stamp = 1700000000000;
const archive = { content: '雪原之前 · 遗迹档案', world: '遗迹', role: 'assistant', seq: 1 };
const message = id => ({
  id, role: id % 2 ? 'user' : 'assistant', ts: stamp + id,
  content: (id === 123 ? '雪原密约' : id === count ? '终点回执' : '雪原行记') +
    ' · F' + String(id).padStart(5, '0') + ' · ' + '在灯塔下读出封存的手札，确认归途仍然畅通。'.repeat(4),
  ...(id === count - 1 && { inputImages: [media] }),
  ...(id === count && { images: [{ url: media, prompt: '验收标记', anchor: '', nsfw: '', ts: stamp }] }),
});

if (operation === 'seed') {
  mkdirSync(root); // 目录已存在就停止，绝不覆盖已有档案。
  const db = new DatabaseSync(join(root, 'game.sqlite3'));
  try {
    db.exec('BEGIN IMMEDIATE; PRAGMA application_id=0x4c484753; PRAGMA user_version=1;');
    db.exec(readFileSync(new URL('../../src-tauri/src/schema.sql', import.meta.url), 'utf8'));
    db.exec('INSERT INTO migrations(id) VALUES(1)');
    const insert = db.prepare('INSERT INTO messages(id,body) VALUES (?,?)');
    for (let i = 1; i <= count; i++) insert.run(i, JSON.stringify(message(i)));
    db.prepare('INSERT INTO archive(seq,body) VALUES(1,?)').run(JSON.stringify(archive));
    const meta = {
      id: fixture, name: '雪原旧档', appVersion: '0.1.0', createdAt: stamp, updatedAt: stamp,
      preview: { turn: 1, playerName: '旅人', location: '遗迹', lastText: '雪原旧档回执' },
      tipMsgId: 2,
    };
    const data = { stores: {}, messages: [message(1), { ...message(2), content: '雪原旧档回执', inputImages: [media] }],
      narrativeArchive: [archive] };
    db.prepare('INSERT INTO slots(id,meta,body) VALUES (?,?,?)').run(fixture, JSON.stringify(meta), JSON.stringify({ ...meta, data }));
    db.exec('COMMIT');
    console.log('v1 fixture ready', identifier);
  } finally { db.close(); }
} else {
  const pointer = join(root, 'active-profile');
  const folder = existsSync(pointer) ? readFileSync(pointer, 'utf8').trim() : '';
  if (folder) assert.match(folder, /^restore-[a-zA-Z0-9]{6,32}$/);
  const legacy = operation === 'check-legacy';
  const restored = operation === 'check-restored';
  if (restored) assert.ok(folder, '完整恢复必须切换到独立目录');
  const base = join(root, folder);
  const db = new DatabaseSync(join(base, 'game.sqlite3'), { readOnly: true });
  try {
    const one = sql => Object.values(db.prepare(sql).get())[0];
    assert.equal(one('PRAGMA integrity_check'), 'ok');
    assert.equal(one('PRAGMA application_id'), 0x4c484753);
    assert.equal(one('PRAGMA user_version'), 2);
    assert.equal(one('SELECT count(*) FROM migrations WHERE id=1'), 1);
    assert.equal(one('SELECT count(*) FROM messages'), legacy ? 2 : count);
    let n = 0;
    for (const row of db.prepare('SELECT id,body FROM messages ORDER BY id').iterate()) {
      const actual = JSON.parse(row.body);
      const expected = message(++n);
      assert.equal(row.id, n);
      assert.equal(actual.id, n);
      assert.equal(actual.role, expected.role);
      assert.equal(actual.content, legacy && n === 2 ? '雪原旧档回执' : expected.content);
      if (legacy && n === 2) assert.ok(row.body.includes(hash) && !row.body.includes(media));
      if (n >= count - 1) assert.ok(row.body.includes(hash) && !row.body.includes(media));
    }
    // 切档会重新分配自增序号，按归档内容与顺序验证。
    assert.equal(one('SELECT count(*) FROM archive'), 1);
    const archived = JSON.parse(one('SELECT body FROM archive ORDER BY seq LIMIT 1'));
    for (const key of ['content', 'role', 'world']) assert.equal(archived[key], archive[key]);
    const slot = db.prepare('SELECT body FROM slots WHERE id=?').get(fixture);
    assert.equal(JSON.parse(slot.body).data.messages[1].content, '雪原旧档回执');
    assert.ok(slot.body.includes(hash) && !slot.body.includes(media));
    assert.ok(readFileSync(join(base, 'images', hash + '.img')).equals(image));
    if (legacy || restored) {
      // 先在旧客户端创建普通手动档，后续的读档和完整恢复都必须保留它。
      const manual = one("SELECT count(*) FROM slots WHERE id GLOB 'slot_[0-9]*' AND json_extract(meta,'$.preview.turn')=5000 AND json_array_length(body,'$.data.messages')=10000");
      assert.ok(manual > 0, '未找到旧客户端的万楼手动档');
    }
    if (legacy) {
      // 等待自动存档后再核对，防止两楼正文复用上一局的 5000 回合。
      const auto = db.prepare("SELECT meta,body FROM slots WHERE id='autosave'").get();
      assert.equal(JSON.parse(auto.meta).preview.turn, 1);
      assert.equal(JSON.parse(auto.body).data.messages.length, 2);
    }
    console.log(JSON.stringify({ integrity: 'ok', version: 2, messages: n, slot: fixture, archive: 1,
      imageSha256: hash, restored: !!folder, slots: one('SELECT count(*) FROM slots') }));
  } finally { db.close(); }
}
