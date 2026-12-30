export default function Toggle({ checked, onChange, label }: { checked: boolean; onChange: () => void; label?: string }) {
  return (
    <button
      {...(label ? { role: 'switch', 'aria-label': label, 'aria-checked': checked } : {})}
      onClick={onChange}
      className={`shrink-0 w-9 h-5 rounded-full border transition-colors ${
        checked ? 'bg-god/30 border-god/50' : 'bg-void border-edge'
      }`}
    >
      <div
        className="w-3 h-3 rounded-full bg-white mx-1 transition-all"
        style={{ transform: checked ? 'translateX(16px)' : 'none' }}
      />
    </button>
  );
}
