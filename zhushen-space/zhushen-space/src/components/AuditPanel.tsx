import { SheetHeading } from './PanelChrome';
import AuditRollback from './AuditRollback';

/* 右侧导航「🧾 审计」弹窗：包一层模态外壳，内容复用 AuditRollback。 */
export default function AuditPanel({ onClose }: { onClose: () => void }) {
  return (
    <div data-sheet-veil="" className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-sheet="Audit" className="w-full max-w-2xl h-[88dvh] flex flex-col rounded-2xl border border-edge bg-void shadow-[0_0_60px_rgba(0,0,0,0.8)] overflow-hidden">
        <SheetHeading id="audit" name="变量审计 · 回滚" subtitle="查阅变化记录，按需还原变量" onClose={onClose} />
        <div className="flex-1 overflow-y-auto p-4"><AuditRollback /></div>
      </div>
    </div>
  );
}
