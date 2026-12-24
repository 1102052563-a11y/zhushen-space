import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { DEFAULT_PLAYER_PROFILE, type PlayerProfile } from '../store/playerStore';
import { IdentityDossier } from './PlayerSidebar';

function render(fields: Partial<PlayerProfile>) {
  const profile = { ...DEFAULT_PLAYER_PROFILE, ...fields };
  const setProfile = vi.fn();
  const html = renderToStaticMarkup(createElement(IdentityDossier, {
    profile, setProfile, effAttrs: profile.attrs,
  }));
  expect(setProfile).not.toHaveBeenCalled();
  return html;
}

it('入园前职业、当前职业与主角背景分别显示，详情中保留换行和完整原文', () => {
  const background = '边境长大。\n' + '经历与出身。'.repeat(30);
  const html = render({
    preParadiseJob: '钟表匠', profession: '猎手', background,
    race: '精灵', raceDetail: '对光敏感', personality: '谨慎', personalityDetail: '习惯先观察',
  });
  expect(html).toMatch(/>入园前职业<[^]*?>钟表匠<\/button>/);
  expect(html).toMatch(/>当前职业<[^]*?>猎手<\/button>/);
  expect(html).toMatch(/>种族<[^]*?>精灵<\/button>/);
  expect(html).toMatch(/>性格<[^]*?>谨慎<\/button>/);
  expect(html).toContain('aria-label="编辑主角背景"');
  expect(html).toContain(background + '</textarea>');
  expect(html).toMatch(/aria-label="编辑种族详情"[^>]*>对光敏感<\/textarea>/);
  expect(html).toMatch(/aria-label="编辑性格详情"[^>]*>习惯先观察<\/textarea>/);
  expect(html).not.toContain('<details open');
});

it('缺档时保留空白，不用职业或短标签代填长文，不用旧生物强度覆盖公式', () => {
  const html = render({
    preParadiseJob: '药剂师', race: '人类', personality: '温和', bioStrength: '废弃档位',
  });
  expect(html.match(/>未填写</g)).toHaveLength(3);
  expect(html.match(/<textarea [^>]*><\/textarea>/g)).toHaveLength(3);
  expect(html).toContain('自动计算');
  expect(html).toContain('bio-chip');
  expect(html).not.toContain('废弃档位');
});

it('只有背景和种族详情的旧档仍可查看，简短字段不借用其他数据', () => {
  const html = render({ background: '曾在边境生活', raceDetail: '夜视能力', profession: '刺客' });
  expect(html).toContain('>填写入园前职业</button>');
  expect(html).toContain('>填写种族</button>');
  expect(html).toContain('>夜视能力</textarea>');
  expect(html).toContain('>曾在边境生活</textarea>');
});
