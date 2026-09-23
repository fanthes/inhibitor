import { t, type Lang } from "../i18n";

interface Props {
  lang: Lang;
  onChange: (l: Lang) => void;
}

/** top-right language switcher: 🇹🇷 / 🇬🇧 */
export default function LangSwitch({ lang, onChange }: Props) {
  const options: { id: Lang; flag: string; label: string }[] = [
    { id: "tr", flag: "🇹🇷", label: t(lang, "lang.tr") },
    { id: "en", flag: "🇬🇧", label: t(lang, "lang.en") },
  ];
  return (
    <div className="cs-panel flex items-center gap-1 rounded-md p-1">
      {options.map((o) => (
        <button
          key={o.id}
          onClick={() => onChange(o.id)}
          title={o.label}
          className={`flex h-8 w-10 items-center justify-center rounded text-[18px] leading-none transition ${
            lang === o.id ? "bg-amber-500/85 ring-1 ring-amber-300" : "bg-white/5 hover:bg-white/15"
          }`}
        >
          <span aria-hidden>{o.flag}</span>
        </button>
      ))}
    </div>
  );
}
