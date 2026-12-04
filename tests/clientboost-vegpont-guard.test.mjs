import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

/**
 * Forrás-őrök az ÚTVONALRA, ami ügyfél-adatot ad át egy másik rendszernek.
 *
 * Ezeket nem lehet egységteszttel megfogni (a végpont Next-futtatókörnyezetet kíván), a hiányuk
 * viszont komoly: egy jegy-ellenőrzés nélküli végpontot bárki hívhatna, egy naplósor pedig
 * ügyfél-adatot írna a felhő-naplóba.
 */

const route = readFileSync(new URL("../src/app/api/clientboost/intake/route.ts", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/lib/clientboost-api.ts", import.meta.url), "utf8");
const panel = readFileSync(new URL("../src/components/admin/ClientBoostHandoverPanel.tsx", import.meta.url), "utf8");

describe("a ClientBoost-végpont őrei", () => {
  it("a bejelentkezési jegyet a ClientBoost-hívás ELŐTT ellenőrzi", () => {
    const ellenorzes = route.indexOf("verifyAdminIdToken");
    const hivas = route.indexOf("clientboostCreateIntake(");
    assert.ok(ellenorzes > 0, "a végpontnak ellenőriznie kell az admin jegyét");
    assert.ok(hivas > 0, "a végpont hívja a bekérés létrehozását");
    assert.ok(ellenorzes < hivas, "az ellenőrzés a hívás elé kell");
  });

  it("nem naplóz: egy hibanapló itt ügyfél-adatot írna a felhő-naplóba", () => {
    assert.equal(/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(route), false);
  });

  it("a fájl-URL-t szűk hoszt-listához méri, mielőtt letölti", () => {
    assert.ok(route.includes("allowedFileUrl"), "ellenőrzés nélkül a szervert idegen címek letöltésére lehetne használni");
    const ellenorzes = route.indexOf("allowedFileUrl(fajl.url)");
    const letoltes = route.indexOf("await fetch(fajl.url)");
    assert.ok(ellenorzes > 0 && letoltes > 0 && ellenorzes < letoltes);
  });

  it("a feltöltött fájlt le is zárja - lezárás nélkül a beküldés nem számolja", () => {
    assert.ok(route.includes("clientboostFinalizeFile"));
  });

  it("a kulcsot a kliens-kód nem láthatja: a kliens csak a saját végpontunkat hívja", () => {
    assert.equal(/CLIENTBOOST_API_KEY/.test(panel), false);
    assert.ok(panel.includes("/api/clientboost/intake"));
    // A kulcsos modul csak szerveroldalon futhat - ezt a modul maga is kikényszeríti.
    assert.ok(api.includes('typeof window !== "undefined"'));
  });

  it("a kulcsnak NINCS NEXT_PUBLIC_ tartaléka: az a böngésző-csomagba fordulna", () => {
    assert.equal(/NEXT_PUBLIC_CLIENTBOOST/.test(api), false);
  });
});
