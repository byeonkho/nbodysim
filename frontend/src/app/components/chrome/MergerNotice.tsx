import { Merge } from "lucide-react";
import { useSelector } from "react-redux";
import type { RootState } from "@/app/store/Store";

export function MergerNotice({ mobile }: { mobile: boolean }) {
  const last = useSelector(
    ({ simulation }: RootState) =>
      simulation.mergerHistory[simulation.mergerCount - 1],
  );
  if (!last) return null;
  return (
    <div
      role="status"
      className={`pointer-events-none absolute left-1/2 flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full border border-[#f2c184]/20 bg-[#16151c]/90 px-3 py-1.5 text-xs whitespace-nowrap text-[#ffdaaa] ${mobile ? "top-[calc(68px+env(safe-area-inset-top))]" : "top-[132px]"}`}
    >
      <Merge aria-hidden className="size-3.5" />
      {last.absorbed} merged into {last.survivor}
    </div>
  );
}
