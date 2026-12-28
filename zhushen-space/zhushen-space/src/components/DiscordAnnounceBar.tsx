// 官方频道只在开局页显示，和标题工具栏共用同一排操作。
export const DISCORD_INVITE = 'https://discord.gg/S2KUuk6Qq';

export default function DiscordAnnounceBar() {
  return (
    <a href={DISCORD_INVITE} target="_blank" rel="noopener noreferrer"
      title="加入官方 Discord 频道 / Join our official Discord" aria-label="官方 Discord 频道">
      <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="currentColor">
        <path fillRule="evenodd" d="M5 4.7 9.5 3l.8 1.6a22 22 0 0 1 3.4 0l.8-1.6L19 4.7c2.7 4 3.9 8 3.6 12.2-1.7 1.5-3.5 2.5-5.6 3.2l-1.5-2.4 2.1-1-.5-.4a13.5 13.5 0 0 1-10.2 0l-.5.4 2.1 1L7 20.1c-2.1-.7-3.9-1.7-5.6-3.2C1.1 12.7 2.3 8.7 5 4.7ZM8.4 9.5a1.9 2.3 0 1 0 0 4.6 1.9 2.3 0 1 0 0-4.6Zm7.2 0a1.9 2.3 0 1 0 0 4.6 1.9 2.3 0 1 0 0-4.6Z"/>
      </svg>
      <span>官方 Discord</span>
      <svg aria-hidden="true" width="11" height="11" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.35" fill="none"><path d="m2 10 8-8M3 2h7v7"/></svg>
    </a>
  );
}
