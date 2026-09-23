interface Props {
  label: string;
  on: boolean;
  onChange: (v: boolean) => void;
}

/** shared on/off switch used by the settings panels and the multiplayer menu */
export default function Toggle({ label, on, onChange }: Props) {
  return (
    <button onClick={() => onChange(!on)} className="flex w-full items-center justify-between">
      <span className="mono text-[11px] tracking-widest text-white/60">{label}</span>
      <span className={`relative h-5 w-10 rounded-full transition ${on ? "bg-amber-500" : "bg-white/15"}`} aria-hidden>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${on ? "left-5" : "left-0.5"}`} />
      </span>
    </button>
  );
}
