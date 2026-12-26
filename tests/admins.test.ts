import { describe, expect, it } from "vitest";
import { canChangeRole, canEditProfile, canRemove, parseNewAdmin, rolesAddableBy, type AdminRow } from "@/lib/admins";

const list: AdminRow[] = [
  { github_username: "haise-727", role: "owner" },
  { github_username: "sharann-del", role: "owner" },
  { github_username: "ada", role: "admin" },
];

describe("parseNewAdmin", () => {
  it("accepts all five levels with name and optional department", () => {
    for (const r of ["member", "creator", "admin", "owner"]) {
      expect(parseNewAdmin("ada", r, "Ada Lovelace", r === "owner" ? "Board" : "Web Development", "owner")).toMatchObject({
        ok: true,
        role: r,
        display_name: "Ada Lovelace",
      });
    }
  });
  it("normalises case, spaces and a leading @", () => {
    expect(parseNewAdmin("  @Sharann-Del ", "admin", " Sharann M ", "Operations", "admin")).toEqual({
      ok: true,
      username: "sharann-del",
      role: "admin",
      display_name: "Sharann M",
      department: "Operations",
    });
  });
  it("rejects missing/invalid names, usernames, roles, and unauthorized Board assignments", () => {
    expect(parseNewAdmin("ada", "admin", " ", "Web Development", "owner").ok).toBe(false);
    expect(parseNewAdmin("ada", "admin", "A", "Web Development", "owner").ok).toBe(false);
    for (const bad of ["", "-a", "a-", "a--b", "has space", "a/b", "x".repeat(40), "<script>"]) {
      expect(parseNewAdmin(bad, "admin", "Ada Lovelace", "", "owner").ok).toBe(false);
    }
    expect(parseNewAdmin("ada", "editor", "Ada Lovelace", "", "owner").ok).toBe(false); // old level gone
    expect(parseNewAdmin("ada", "superuser", "Ada Lovelace", "", "owner").ok).toBe(false);
    expect(parseNewAdmin("ada", "", "Ada Lovelace", "", "owner").ok).toBe(false);
    // Board division rules
    expect(parseNewAdmin("ada", "creator", "Ada", "Board", "owner").ok).toBe(false);
    expect(parseNewAdmin("ada", "admin", "Ada", "Board", "admin").ok).toBe(false); // admin cannot grant Board
    expect(parseNewAdmin("ada", "admin", "Ada", "Board", "owner").ok).toBe(true); // owner can grant Board to admin
    expect(parseNewAdmin("ada", "admin", "Ada", "Invalid Dept", "owner").ok).toBe(false);
  });
});

describe("canEditProfile", () => {
  it("lets admins edit non-owner/non-Board profiles, reserves Board/owner edits for owners", () => {
    expect(canEditProfile("admin", "member", "Web Development", "Operations").ok).toBe(true);
    expect(canEditProfile("admin", "admin", "Operations", "Finance").ok).toBe(true);
    expect(canEditProfile("admin", "admin", "Operations", "Board").ok).toBe(false);
    expect(canEditProfile("admin", "admin", "Board", "Operations").ok).toBe(false);
    expect(canEditProfile("admin", "owner", "Board", "Board").ok).toBe(false);
    expect(canEditProfile("owner", "admin", "Operations", "Board").ok).toBe(true);
    expect(canEditProfile("creator", "member", null, "Web Development").ok).toBe(false);
  });
});

describe("canRemove", () => {
  it("lets an owner remove an editor or another owner", () => {
    expect(canRemove(list, "haise-727", "ada").ok).toBe(true);
    expect(canRemove(list, "haise-727", "sharann-del").ok).toBe(true);
  });
  it("never removes yourself or the last owner", () => {
    expect(canRemove(list, "haise-727", "haise-727").ok).toBe(false);
    const one: AdminRow[] = [{ github_username: "a", role: "owner" }, { github_username: "b", role: "admin" }];
    expect(canRemove(one, "b", "a").ok).toBe(false);
  });
  it("reports a missing person", () => expect(canRemove(list, "haise-727", "nobody").ok).toBe(false));
});

describe("canChangeRole", () => {
  it("allows promoting and demoting other people when another owner remains", () => {
    expect(canChangeRole(list, "haise-727", "ada", "owner").ok).toBe(true);
    expect(canChangeRole(list, "haise-727", "sharann-del", "admin").ok).toBe(true);
  });
  it("nobody changes their own level, not even an owner", () => {
    expect(canChangeRole(list, "haise-727", "haise-727", "admin").ok).toBe(false);
    expect(canChangeRole(list, "haise-727", "haise-727", "owner").ok).toBe(false);
    expect(canChangeRole(list, "ada", "ada", "owner").ok).toBe(false);
  });
  it("refuses to demote the last owner", () => {
    const one: AdminRow[] = [{ github_username: "a", role: "owner" }, { github_username: "b", role: "admin" }];
    expect(canChangeRole(one, "b", "a", "admin").ok).toBe(false);
  });
  it("reports a missing person", () => expect(canChangeRole(list, "haise-727", "nobody", "admin").ok).toBe(false));
});

describe("rolesAddableBy", () => {
  it("owners give any level, admins up to admin, others none", () => {
    expect(rolesAddableBy("owner")).toEqual(["member", "creator", "admin", "owner"]);
    expect(rolesAddableBy("admin")).toEqual(["member", "creator", "admin"]);
    expect(rolesAddableBy("creator")).toEqual([]);
    expect(rolesAddableBy("member")).toEqual([]);
  });
});
