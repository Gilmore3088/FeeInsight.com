import { describe, expect, it } from "vitest";
import type { FeeScene } from "../types";
import { FEE_SCENES } from ".";

/**
 * Every figure a reader sees in a scene must agree with the scene's own amounts. The diagram
 * draws the item, the charges and the total from data, but captions, notes, the takeaway and the
 * screen-reader text are written by hand, so a later edit can leave a "$45" that no longer adds up.
 * This re-derives each printed dollar figure and percentage from the scene's amounts.
 */

const MAX_REPEAT = 12; // A charge repeated monthly for up to a year.

/** Every subset sum of a list (a scene has at most two charges). */
function subsetSums(values: number[]): number[] {
  return values.reduce<number[]>((sums, v) => [...sums, ...sums.map((s) => s + v)], [0]);
}

/** The amounts a scene states as data, and the totals its diagram shows. */
function sceneAmounts(scene: FeeScene, withSetTotals: boolean): number[] {
  const byId = new Map(scene.charges.map((c) => [c.id, c.amount]));
  const amounts = [...scene.charges.map((c) => c.amount), ...(scene.inputs ?? [])];
  for (const { frame } of scene.steps) {
    if (frame.item?.amount !== undefined) amounts.push(frame.item.amount);
    if (frame.total) {
      const sum = frame.charges.reduce((s, id) => s + (byId.get(id) ?? 0), 0);
      if (frame.total.amount === undefined) amounts.push(sum);
      else if (withSetTotals) amounts.push(frame.total.amount);
    }
  }
  return [...new Set(amounts)];
}

/** Every figure the scene's amounts support: themselves, sums, differences and a repeated charge. */
function derivable(scene: FeeScene, withSetTotals: boolean): Set<number> {
  const base = sceneAmounts(scene, withSetTotals);
  const charges = scene.charges.map((c) => c.amount);
  const out = new Set<number>(base);
  for (const a of base) {
    for (const b of base) {
      out.add(a + b);
      out.add(Math.abs(a - b));
    }
    for (const s of subsetSums(charges)) out.add(a + s);
  }
  for (const s of subsetSums(charges)) out.add(s);
  for (const c of charges) for (let n = 2; n <= MAX_REPEAT; n++) out.add(c * n);
  return out;
}

/** Every piece of text a reader can see or hear for a scene. */
function sceneWords(scene: FeeScene): string[] {
  return [
    scene.title,
    scene.takeaway,
    scene.describe,
    ...scene.charges.map((c) => c.label),
    ...scene.steps.flatMap((s) => [
      s.caption,
      s.frame.item?.label,
      s.frame.item?.status,
      s.frame.total?.label,
      s.frame.total?.note,
      s.frame.fork?.a,
      s.frame.fork?.b,
      ...(s.frame.lookFor ?? []),
    ]),
  ].filter((t): t is string => Boolean(t));
}

const dollarFigures = (text: string) =>
  [...text.matchAll(/\$([\d,]+)/g)].map((m) => Number(m[1].replace(/,/g, "")));
const percentFigures = (text: string) => [...text.matchAll(/(\d+(?:\.\d+)?)%/g)].map((m) => Number(m[1]));

/** Problems with one scene's figures, as readable lines. */
function figureProblems(scene: FeeScene): string[] {
  const problems: string[] = [];
  const supported = derivable(scene, true);
  const plain = derivable(scene, false);
  for (const { id, frame } of scene.steps) {
    const set = frame.total?.amount;
    if (set !== undefined && !plain.has(set)) {
      problems.push(`${id}: total $${set} does not follow from the scene's amounts`);
    }
  }
  const charges = scene.charges.map((c) => c.amount);
  const amounts = sceneAmounts(scene, false);
  for (const text of sceneWords(scene)) {
    for (const n of dollarFigures(text)) {
      if (!supported.has(n)) problems.push(`"$${n}" in "${text}" does not follow from the scene's amounts`);
    }
    for (const p of percentFigures(text)) {
      const fits = charges.some((c) => amounts.some((a) => a > 0 && Math.abs((c / a) * 100 - p) < 1e-9));
      if (!fits) problems.push(`"${p}%" in "${text}" is not any charge as a share of an amount`);
    }
  }
  return problems;
}

describe("fee animation figures", () => {
  it.each(Object.entries(FEE_SCENES))("%s prints only figures its own amounts support", (_id, scene) => {
    expect(figureProblems(scene)).toEqual([]);
  });

  it("catches a figure that no longer adds up", () => {
    const atm = FEE_SCENES.atm_two_fee;
    const broken: FeeScene = { ...atm, describe: atm.describe.replace("$5 in fees", "$11 in fees") };
    expect(broken.describe).toContain("$11 in fees");
    expect(figureProblems(broken).join("\n")).toMatch(/\$11/);
  });

  it("catches a percentage that does not match its charge", () => {
    const fx = FEE_SCENES.foreign_transaction;
    const broken: FeeScene = { ...fx, describe: fx.describe.replace("3%", "4%") };
    expect(broken.describe).toContain("4%");
    expect(figureProblems(broken).join("\n")).toMatch(/4%/);
  });

  it("catches a set total that does not follow from the scene", () => {
    const monthly = FEE_SCENES.monthly_maintenance;
    const broken: FeeScene = {
      ...monthly,
      steps: monthly.steps.map((s) =>
        s.frame.total ? { ...s, frame: { ...s.frame, total: { ...s.frame.total, amount: 125 } } } : s,
      ),
    };
    expect(figureProblems(broken).join("\n")).toMatch(/total \$125/);
  });

  it("catches a balance the words use but the scene does not declare", () => {
    const od = FEE_SCENES.overdraft;
    const broken: FeeScene = { ...od, inputs: [] };
    expect(figureProblems(broken).join("\n")).toMatch(/\$40/);
  });
});
