// @vitest-environment node
/**
 * Runs the metro reads behind the institution page's peer sets against connection-local copies of
 * the branch tables. Each read is now one trip to the database (findings
 * 2026-12-18-peer-set-reads-in-rounds.md), so these check the single queries choose what the
 * step-by-step reads chose. Names and amounts are invented: no figure here is live data.
 */
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ db: null as postgres.Sql | null, queries: 0 }));
vi.mock("./connection", () => ({
  sql: new Proxy(() => {}, {
    apply: (_target, _this, args) => {
      state.queries += 1;
      return Reflect.apply(state.db!, state.db, args);
    },
    get: (_target, key) => {
      const value = Reflect.get(state.db!, key);
      return typeof value === "function" ? value.bind(state.db) : value;
    },
  }),
}));
import { getHomeMarket, getMarketBranchCities, getMarketInstitutionIds, getMarketPresence } from "./peer-markets";

const connection = process.env.E2E_DATABASE_URL;

describe.skipIf(!connection)("peer set metro reads in PostgreSQL", () => {
  let db: postgres.Sql;
  beforeAll(async () => {
    if (!connection || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(connection).hostname)) throw new Error("Peer market SQL tests require an owned loopback database");
    db = postgres(connection, { max: 1, ssl: "require" });
    state.db = db;
    // Temporary tables shadow the real ones for this connection only; nothing persists. The test
    // database's schema has no credit_union_branches, so that one is built with the columns read.
    await db.unsafe(`CREATE TEMP TABLE institution_branch_deposits AS SELECT * FROM public.institution_branch_deposits WITH NO DATA`);
    await db.unsafe(`CREATE TEMP TABLE credit_union_branches (institution_id bigint, state text, city text)`);
  });
  afterAll(async () => { if (db) await db.end(); state.db = null; });
  beforeEach(async () => {
    await db`TRUNCATE institution_branch_deposits, credit_union_branches`;
    // Bank 1 has two Tallahassee branches and one in Miami; bank 2 is in Tallahassee and bank 3 in
    // Miami. An older year still names another metro. Metro 99999 has a branch with no institution.
    await db`INSERT INTO institution_branch_deposits (institution_id, year, msa_code, msa_name, state, city, deposits) VALUES
      (1, 2024, 111, 'Old Metro', 'FL', 'TALLAHASSEE', 5),
      (1, 2025, 45220, 'Tallahassee, FL', 'FL', 'Tallahassee', 10),
      (1, 2025, 45220, 'Tallahassee, FL', 'FL', 'Tallahassee', 10),
      (1, 2025, 33100, 'Miami, FL', 'FL', 'Miami', 10),
      (2, 2025, 45220, 'Tallahassee, FL', 'FL', 'TALLAHASSEE', 20),
      (3, 2025, 33100, 'Miami, FL', 'FL', 'Miami', 20),
      (NULL, 2025, 99999, 'Empty Metro', 'GA', 'NOWHERE', 1)`;
    // Credit union 50 has two Tallahassee branches and one in Miami; 51 only in a city with no bank branch.
    await db`INSERT INTO credit_union_branches (institution_id, state, city) VALUES
      (50, 'FL', 'tallahassee'), (50, 'FL', 'TALLAHASSEE'), (50, 'FL', 'Miami'), (51, 'FL', 'Orlando')`;
    state.queries = 0;
  });

  it("should_find_the_home_metro_in_one_read_for_banks_and_credit_unions", async () => {
    expect(await getHomeMarket(1)).toEqual({ code: 45220, name: "Tallahassee, FL" });
    expect(await getHomeMarket(50)).toEqual({ code: 45220, name: "Tallahassee, FL" });
    expect(await getHomeMarket(51)).toBeNull();
    expect(await getHomeMarket(999)).toBeNull();
    expect(state.queries).toBe(4);
  });

  it("should_tell_an_unknown_metro_from_a_known_one_with_no_members_in_one_read", async () => {
    const tallahassee = await getMarketInstitutionIds(45220);
    expect(tallahassee?.market).toEqual({ code: 45220, name: "Tallahassee, FL" });
    expect([...tallahassee!.ids].sort()).toEqual([1, 2, 50]);
    expect(await getMarketInstitutionIds(99999)).toEqual({ market: { code: 99999, name: "Empty Metro" }, ids: new Set() });
    // A metro only an older year names is not a current metro.
    expect(await getMarketInstitutionIds(111)).toBeNull();
    expect(state.queries).toBe(3);
  });

  it("should_read_branch_cities_and_presence_for_the_latest_year", async () => {
    expect(await getMarketBranchCities(45220, [1, 2, 50])).toEqual(expect.arrayContaining([
      { institution_id: 1, city: "TALLAHASSEE", state: "FL" },
      { institution_id: 2, city: "TALLAHASSEE", state: "FL" },
      { institution_id: 50, city: "TALLAHASSEE", state: "FL" },
    ]));
    const presence = await getMarketPresence(45220, [1, 2, 50]);
    expect(presence.totalDeposits).toBe(40_000);
    expect(presence.rows).toEqual(expect.arrayContaining([
      { institution_id: 1, branches: 2, deposits: 20_000 },
      { institution_id: 2, branches: 1, deposits: 20_000 },
      { institution_id: 50, branches: 2, deposits: null },
    ]));
  });
});
