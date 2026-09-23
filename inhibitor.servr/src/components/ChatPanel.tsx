import { useEffect, useRef, useState } from "react";
import { t, type Lang } from "../i18n";

export interface ChatMessage {
  id: number;
  from: string;
  team: "ct" | "t";
  text: string;
  scope: "all" | "team";
  self: boolean;
}

interface Props {
  lang: Lang;
  open: boolean;
  messages: ChatMessage[];
  scope: "all" | "team";
  onScope: (scope: "all" | "team") => void;
  onSend: (text: string, scope: "all" | "team") => void;
  onClose: () => void;
}

/**
 * In-game chat. ENTER opens it (handled in App), ENTER sends, ESC closes.
 * While it is open the engine suspends every gameplay input.
 */
export default function ChatPanel({ lang, open, messages, scope, onScope, onSend, onClose }: Props) {
  const L = (k: string, v?: Record<string, string | number>) => t(lang, k, v);
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
    else setText("");
  }, [open]);

  const recent = messages.slice(-6);

  return (
    <div className="pointer-events-none absolute bottom-[92px] left-4 flex w-[430px] flex-col gap-1">
      {/* ---- message log (always visible) ---- */}
      {recent.map((m) => (
        <div
          key={m.id}
          className={`mono w-fit max-w-full rounded px-2 py-[3px] text-[12px] ${
            m.scope === "team" ? "bg-emerald-950/75" : "bg-black/65"
          }`}
        >
          <span className={m.scope === "team" ? "text-emerald-300" : m.team === "t" ? "text-amber-300" : "text-sky-300"}>
            {m.scope === "team" ? "[TEAM] " : ""}
            {m.from}
          </span>
          <span className="text-white/50">: </span>
          <span className={m.self ? "text-amber-100" : "text-white/85"}>{m.text}</span>
        </div>
      ))}

      {/* ---- input row ---- */}
      {open ? (
        <div className="pointer-events-auto flex items-center gap-1">
          <button
            onClick={() => onScope(scope === "all" ? "team" : "all")}
            title={L("chat.scopeHint")}
            className={`mono rounded px-2 py-1.5 text-[11px] font-bold tracking-widest ${
              scope === "team" ? "bg-emerald-500 text-black" : "bg-sky-500 text-black"
            }`}
          >
            {scope === "team" ? L("chat.team") : L("chat.all")}
          </button>
          <input
            ref={inputRef}
            value={text}
            maxLength={120}
            placeholder={L("chat.placeholder")}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") {
                if (text.trim()) onSend(text, scope);
                setText("");
                onClose();
              } else if (e.key === "Escape") {
                setText("");
                onClose();
              }
            }}
            className="mono flex-1 rounded border border-white/15 bg-black/70 px-2 py-1.5 text-[12px] text-white outline-none focus:border-amber-400/70"
          />
          <span className="mono rounded bg-black/60 px-2 py-1.5 text-[10px] tracking-widest text-white/45">
            ENTER ⏎
          </span>
        </div>
      ) : (
        <div className="mono w-fit rounded bg-black/45 px-2 py-[3px] text-[10px] tracking-widest text-white/40">
          {L("chat.hint")}
        </div>
      )}
    </div>
  );
}
