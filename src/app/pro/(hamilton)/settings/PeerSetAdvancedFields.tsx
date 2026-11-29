"use client";

import {
  PEER_REGULATOR_LABELS,
  SAVED_PEER_REGULATORS,
  type SavedPeerDimensions,
} from "@/lib/hamilton/saved-peer-dimensions";

const inputClass =
  "w-full rounded-md border border-warm-300 bg-white px-3 py-2 text-sm text-warm-900 focus:border-terra focus:outline-none focus:ring-1 focus:ring-terra";
const fieldLabel = "block text-sm font-medium text-warm-800";
const DOLLARS_PER_MILLION = 1_000_000;

/** The research subject's holding company, when one is on record. */
export interface PeerSetHoldingCompany {
  rssd: string;
  name: string | null;
}

const millions = (dollars: number | undefined) =>
  dollars === undefined ? "" : String(+(dollars / DOLLARS_PER_MILLION).toFixed(1));

/**
 * The wider peer-group filters: a total-assets range, regulators, the credit union charter and
 * the research institution's holding company. Each one narrows the group; blank keeps everyone.
 */
export function PeerSetAdvancedFields({
  initial,
  holdingCompany,
}: {
  initial: SavedPeerDimensions | null;
  holdingCompany: PeerSetHoldingCompany | null;
}) {
  const regulators = new Set(initial?.regulators ?? []);
  // An edited group keeps the holding company it was saved with, even for another subject.
  const savedRssd = initial?.holding_company_rssd;
  const company = savedRssd
    ? { rssd: savedRssd, name: initial?.holding_company_name ?? (holdingCompany?.rssd === savedRssd ? holdingCompany.name : null) }
    : holdingCompany;
  const open = Boolean(initial && (initial.asset_min !== undefined || initial.asset_max !== undefined || regulators.size || initial.cu_charter || savedRssd));

  return (
    <details open={open}>
      <summary className="cursor-pointer text-sm font-medium text-warm-800">
        More filters: total assets, regulator, credit union charter, holding company (optional)
      </summary>
      <div className="mt-3 flex flex-col gap-4">
        <fieldset>
          <legend className={fieldLabel}>Total assets, in $ millions</legend>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              name="asset_min_m"
              inputMode="decimal"
              aria-label="Lowest total assets, in $ millions"
              placeholder="From"
              defaultValue={millions(initial?.asset_min)}
              className={`${inputClass} w-32`}
            />
            <span className="text-sm text-warm-600">to</span>
            <input
              name="asset_max_m"
              inputMode="decimal"
              aria-label="Highest total assets, in $ millions"
              placeholder="To"
              defaultValue={millions(initial?.asset_max)}
              className={`${inputClass} w-32`}
            />
          </div>
          <p className="mt-1 text-xs text-warm-600">For example 500 to 2,000 for $500M to $2B. Leave one side blank for no limit.</p>
        </fieldset>

        <fieldset>
          <legend className={fieldLabel}>Regulator</legend>
          <div className="mt-2 flex flex-wrap gap-4">
            {SAVED_PEER_REGULATORS.map((key) => (
              <label key={key} className="flex cursor-pointer items-center gap-1.5 text-sm text-warm-800">
                <input type="checkbox" name="regulators" value={key} defaultChecked={regulators.has(key)} className="accent-terra" />
                {PEER_REGULATOR_LABELS[key]}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className={fieldLabel}>Credit union charter</legend>
          <div className="mt-2 flex flex-wrap gap-4">
            {[
              { value: "", label: "Any" },
              { value: "federal", label: "Federal" },
              { value: "state", label: "State" },
            ].map((opt) => (
              <label key={opt.value} className="flex cursor-pointer items-center gap-1.5 text-sm text-warm-800">
                <input
                  type="radio"
                  name="cu_charter"
                  value={opt.value}
                  defaultChecked={(initial?.cu_charter ?? "") === opt.value}
                  className="accent-terra"
                />
                {opt.label}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-warm-600">Applies only to credit unions.</p>
        </fieldset>

        {company ? (
          <label className="flex cursor-pointer items-start gap-1.5 text-sm text-warm-800">
            <input
              type="checkbox"
              name="holding_company_rssd"
              value={company.rssd}
              defaultChecked={Boolean(savedRssd)}
              className="mt-0.5 accent-terra"
            />
            <span>
              Only institutions in the same holding company
              {company.name ? `: ${company.name}` : " (name not on record)"}
            </span>
          </label>
        ) : null}
      </div>
    </details>
  );
}
