import {
  GRAVITY_SCENARIOS,
  type GravityScenario,
  modelBody,
} from "@/app/constants/GravityScenarios";

export function SystemPicker({
  scenario,
  onSelect,
}: {
  scenario?: GravityScenario;
  onSelect: (id: string) => void;
}) {
  return (
    <select
      aria-label="System preset"
      className="h-9 max-w-[65%] cursor-pointer truncate rounded-chip border border-accent/30 bg-[#23253d] px-2 text-xs font-medium text-[#c9caff] sm:max-w-none sm:px-3 sm:text-sm"
      value={scenario?.id ?? ""}
      onChange={(event) => onSelect(event.target.value)}
    >
      <option value="">Solar system</option>
      <optgroup label="Gravity scenarios">
        {GRAVITY_SCENARIOS.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </optgroup>
    </select>
  );
}

export function ScenarioBodies({
  scenario,
  compact = false,
}: {
  scenario: GravityScenario;
  compact?: boolean;
}) {
  return (
    <div className="flex-1 overflow-y-auto px-1 py-3 md:p-7">
      {!compact && (
        <>
          <p className="eyebrow text-accent">Gravity scenario</p>
          <h3 className="mt-2 text-xl font-semibold text-hi">
            {scenario.title}
          </h3>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-[#bfc2cf]">
            {scenario.description}
          </p>
        </>
      )}
      <ul className="my-5 divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[.02] px-4">
        {scenario.bodies.map((name) => {
          const color = modelBody(name)!.color;
          return (
            <li key={name} className="flex items-center gap-3 py-3 text-sm">
              <span
                aria-hidden
                className="size-4 rounded-full"
                style={{
                  background: `radial-gradient(circle at 35% 30%, white, ${color} 42%, ${color}66)`,
                  boxShadow: `0 0 14px ${color}55`,
                }}
              />
              {name}
            </li>
          );
        })}
      </ul>
      <p className="max-w-lg text-xs leading-relaxed text-[#a6a9ba]">
        The bodies, positions and speeds are fixed at the start. Choose Solar
        system to pick individual bodies.
      </p>
    </div>
  );
}
