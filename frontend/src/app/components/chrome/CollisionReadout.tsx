import { useSelector } from "react-redux";
import {
  type CelestialBodyProperties,
  selectLastSimRequest,
} from "@/app/store/slices/SimulationSlice";

// Match the reference value used to initialize the stellar scenarios.
const SOLAR_GM = 1.32712440018e20;

export function CollisionReadout({ body }: { body?: CelestialBodyProperties }) {
  const enabled = useSelector(selectLastSimRequest)?.mergeOnContact;
  if (!enabled || !body?.radius) return null;
  const mass = (body.mu ?? 0) / SOLAR_GM;
  return (
    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-xs">
      <dt className="text-dim">Mass</dt>
      <dd className="text-right font-mono tabular text-hi">
        {mass >= 0.01
          ? `${Number(mass.toPrecision(4))} ${mass === 1 ? "Sun" : "Suns"}`
          : body.mass
            ? `${body.mass.toExponential(3)} kg`
            : "Massless"}
      </dd>
      <dt className="text-dim">Physical radius</dt>
      <dd className="text-right font-mono tabular text-hi">
        {(body.radius / 1000).toLocaleString("en-US", {
          maximumFractionDigits: 2,
        })}{" "}
        km
      </dd>
    </dl>
  );
}
