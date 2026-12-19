import { describe, expect, it } from "vitest";
import { isLocalTasksDev, isLoopbackDbUrl } from "@/lib/local-dev";

describe("local Docker dev guard", () => {
  it("allows only postgres loopback URLs", () => {
    expect(isLoopbackDbUrl("postgres://postgres:postgres@127.0.0.1:5439/fable_local")).toBe(true);
    expect(isLoopbackDbUrl("postgresql://postgres:postgres@localhost:5439/fable_local")).toBe(true);
    expect(isLoopbackDbUrl("postgres://postgres:postgres@[::1]:5439/fable_local")).toBe(true);

    // Reject remote hosts and non-postgres schemes
    expect(isLoopbackDbUrl("postgres://user:pass@db.example.supabase.co:5432/postgres")).toBe(false);
    expect(isLoopbackDbUrl("postgres://user:pass@10.0.0.5:5432/postgres")).toBe(false);
    expect(isLoopbackDbUrl("https://127.0.0.1:5439/fable_local")).toBe(false);
    expect(isLoopbackDbUrl("")).toBe(false);
    expect(isLoopbackDbUrl(undefined)).toBe(false);
  });

  it("stays disabled unless NODE_ENV=development and LOCAL_TASKS_PG=1", () => {
    expect(isLocalTasksDev()).toBe(false);
  });
});
