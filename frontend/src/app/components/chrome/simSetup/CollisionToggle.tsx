import { useId } from "react";
import { Merge } from "lucide-react";

export function CollisionToggle({
  enabled,
  onChange,
}: {
  enabled: boolean;
  onChange: (value: boolean) => void;
}) {
  const hint = useId();
  return (
    <div className="mb-4 rounded-xl border border-white/10 bg-white/[.03] px-3 py-2.5">
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-describedby={hint}
        className="flex w-full items-center gap-2 rounded-md text-left text-sm font-medium text-hi focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
        onClick={() => onChange(!enabled)}
      >
        <Merge aria-hidden className="size-4 text-accent" />
        Merge on contact
        <span
          aria-hidden
          className={`ml-auto flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 ${enabled ? "bg-accent" : "bg-white/20"}`}
        >
          <span
            className={`size-4 rounded-full transition-transform ${enabled ? "translate-x-4 bg-[#171828]" : "bg-white"}`}
          />
        </span>
      </button>
      <p className="mt-1.5 text-xs leading-relaxed text-dim" id={hint}>
        {enabled
          ? "Bodies combine when their real surfaces touch. The heavier one keeps its name."
          : "Gravity only. Bodies can pass through each other."}
      </p>
    </div>
  );
}
