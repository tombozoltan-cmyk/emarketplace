import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AdminAccessError, adminEmails, isAdminEmail, verifyAdminIdToken } from "../src/lib/admin-access.ts";

// A jegy-ellenőrzés a Google végpontján fut, ezért itt befecskendezett `fetch`-csel próbáljuk.
// Minden jegy és cím kitalált.

const valasz = (status, torzs) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => torzs,
});

describe("az admin névsor", () => {
  it("a kemény névsort mindig tartalmazza, a környezeti változó csak hozzáad", () => {
    const lista = adminEmails("Uj.Admin@Example.com, ");
    assert.ok(lista.includes("emarketplacekft@gmail.com"));
    assert.ok(lista.includes("uj.admin@example.com"));
  });

  it("a környezeti változó nem tud elvenni a kemény névsorból", () => {
    assert.equal(isAdminEmail("emarketplacekft@gmail.com", "mas@example.com"), true);
  });

  it("nem admin címre hamis, üresre is", () => {
    assert.equal(isAdminEmail("idegen@example.com", ""), false);
    assert.equal(isAdminEmail(undefined, ""), false);
    assert.equal(isAdminEmail("", ""), false);
  });

  it("a kis-nagybetű és a szóköz nem jelent más fiókot", () => {
    assert.equal(isAdminEmail("  EMarketplaceKft@Gmail.com ", ""), true);
  });
});

describe("a bejelentkezési jegy ellenőrzése", () => {
  it("érvényes jegyre és admin címre átengedi", async () => {
    const eredmeny = await verifyAdminIdToken("jegy", {
      fetchImpl: async () => valasz(200, { users: [{ email: "EMarketplaceKft@gmail.com" }] }),
    });
    assert.deepEqual(eredmeny, { email: "emarketplacekft@gmail.com" });
  });

  it("hiányzó jegyre 401, és nem is hív hálózatot", async () => {
    let hivtak = false;
    await assert.rejects(
      () =>
        verifyAdminIdToken("  ", {
          fetchImpl: async () => {
            hivtak = true;
            return valasz(200, { users: [{ email: "emarketplacekft@gmail.com" }] });
          },
        }),
      (e) => e instanceof AdminAccessError && e.status === 401,
    );
    assert.equal(hivtak, false);
  });

  it("a Google által elutasított jegyre 401", async () => {
    await assert.rejects(
      () => verifyAdminIdToken("lejart", { fetchImpl: async () => valasz(400, { error: { message: "INVALID_ID_TOKEN" } }) }),
      (e) => e instanceof AdminAccessError && e.status === 401,
    );
  });

  it("érvényes jegy, de NEM admin fiók: 403 - nem engedjük át", async () => {
    await assert.rejects(
      () => verifyAdminIdToken("jegy", { fetchImpl: async () => valasz(200, { users: [{ email: "idegen@example.com" }] }), adminEmailsRaw: "" }),
      (e) => e instanceof AdminAccessError && e.status === 403,
    );
  });

  it("letiltott fiókot nem engedünk át, akkor sem, ha a címe a névsorban van", async () => {
    await assert.rejects(
      () =>
        verifyAdminIdToken("jegy", {
          fetchImpl: async () => valasz(200, { users: [{ email: "emarketplacekft@gmail.com", disabled: true }] }),
        }),
      (e) => e instanceof AdminAccessError && e.status === 401,
    );
  });

  it("üres találati listára sem engedünk át", async () => {
    await assert.rejects(
      () => verifyAdminIdToken("jegy", { fetchImpl: async () => valasz(200, { users: [] }) }),
      (e) => e instanceof AdminAccessError && e.status === 401,
    );
  });

  it("ha az ellenőrzés nem érhető el, az NEM átengedés: 503", async () => {
    await assert.rejects(
      () =>
        verifyAdminIdToken("jegy", {
          fetchImpl: async () => {
            throw new Error("halozat");
          },
        }),
      (e) => e instanceof AdminAccessError && e.status === 503,
    );
  });
});
