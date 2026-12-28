import type { ReactNode } from 'react';
import './VenueHeader.css';

const marks = {
  chatRoom: <><path d="M9 17h22v15H19l-6 5v-5H9zM15 22h10m-10 5h6"/><path d="M16 13V9h21v15h-3"/></>,
  enhance: <><path d="m11 13 6-6 18 15-7 7zM20 22 9 34l4 4 12-12M8 16l12-12m4 26 12-12M29 37h11m-12-4 3-2m5 2 3-4"/></>,
  joy: <><path d="M23 35Q9 22 23 8q14 14 0 27ZM23 35Q6 34 5 17q6 0 11 4m7 14q17-1 18-18-6 0-11 4M12 37q11 4 22 0M23 18v11"/></>,
  arena: <><path d="M15 31 37 9l-2 8-16 17M11 27l10 10m-5-5-6 6M19 23 9 13V9h4l10 10m4 5 5 5m-9-1 5 5m-3 4 10-10m-5 5 6 6"/></>,
};

type Props = {
  id: keyof typeof marks;
  title: string;
  subtitle: ReactNode;
  children?: ReactNode;
  onClose: () => void;
};

export function VenueHeader({ id, title, subtitle, children, onClose }: Props) {
  return (
    <header data-sheet-head="" className="venue-head">
      <svg aria-hidden="true" className="venue-mark" viewBox="0 0 60 60" fill="none" stroke="currentColor">
        <path d="M30 1 59 30 30 59 1 30Z" opacity=".62" />
        <path d="M17 9H9v8m34-8h8v8M9 43v8h8m34-8v8h-8" opacity=".6" />
        <path d="m30 2 3 3-3 3-3-3zm0 50 3 3-3 3-3-3z" fill="currentColor" />
        <g transform="translate(7 7)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{marks[id]}</g>
      </svg>
      <div className="venue-caption">
        <h2 data-sheet-title="">{title}</h2>
        <div>{subtitle}</div>
      </div>
      {children}
      <button type="button" data-sheet-close="" title="关闭" aria-label={'关闭' + title} onClick={onClose}>
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="m4 4 12 12M4 16 16 4" />
        </svg>
      </button>
    </header>
  );
}
