import test, { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CLIENTBOOST_DEFAULT_TIMEOUT_MS,
  CLIENTBOOST_KEY_PREFIX,
  CLIENTBOOST_WHOAMI_PATH,
  ClientBoostApiError,
  ClientBoostConfigError,
  callClientBoost,
  clientboostConfig,
  clientboostWhoami,
  looksLikeClientBoostKey,
} from "../src/lib/clientboost-api.ts";

const KULCS = "sszk_probakulcs_1234567890";
const BEALLITAS = { baseUrl: "https://pelda.invalid", apiKey: KULCS };

/** Rögzíti, mivel hívták, és a megadott választ adja. Hálózatra nem megy. */
const hamisFetch = (valasz = {}) => {
  const hivasok = [];
  const fn = async (url, init) => {
    hivasok.push({ url, init });
    return new Response(valasz.torzs ?? "{}", {
      status: valasz.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  };
  fn.hivasok = hivasok;
  return fn;
};

// --- konfiguráció -----------------------------------------------------------

test("hiányzó környezeti változóknál dob, és mindkettőt megnevezi", () => {
  assert.throws(
    () => clientboostConfig({}),
    (hiba) =>
      hiba instanceof ClientBoostConfigError &&
      hiba.message.includes("CLIENTBOOST_API_URL") &&
      hiba.message.includes("CLIENTBOOST_API_KEY"),
  );
});

test("csak a hiányzó változót nevezi meg", () => {
  assert.throws(
    () => clientboostConfig({ CLIENTBOOST_API_URL: "https://pelda.invalid" }),
    (hiba) =>
      hiba.message.includes("CLIENTBOOST_API_KEY") && !hiba.message.includes("CLIENTBOOST_API_URL"),
  );
});

test("a sima http-t elutasítja, mert a kulcs fejlécben utazik", () => {
  assert.throws(
    () => clientboostConfig({ CLIENTBOOST_API_URL: "http://pelda.invalid", CLIENTBOOST_API_KEY: KULCS }),
    ClientBoostConfigError,
  );
});

test("a lezáró perjelet levágja, hogy ne legyen dupla perjel az útvonalban", () => {
  const c = clientboostConfig({
    CLIENTBOOST_API_URL: "https://pelda.invalid///",
    CLIENTBOOST_API_KEY: KULCS,
  });
  assert.equal(c.baseUrl, "https://pelda.invalid");
});

test("a kulcs alakját józansági szinten ellenőrzi", () => {
  assert.equal(looksLikeClientBoostKey(KULCS), true);
  assert.equal(looksLikeClientBoostKey("rossz_kulcs"), false);
  assert.equal(looksLikeClientBoostKey(CLIENTBOOST_KEY_PREFIX), false);
});

// --- szállítás --------------------------------------------------------------

test("a kulcs Bearer fejlécben megy, és nem az URL-ben", async () => {
  const f = hamisFetch();
  await callClientBoost("/agent-api/whoami", { config: BEALLITAS, fetchImpl: f });

  const { url, init } = f.hivasok[0];
  assert.equal(url, "https://pelda.invalid/agent-api/whoami");
  assert.equal(init.headers.Authorization, `Bearer ${KULCS}`);
  assert.equal(init.headers.Accept, "application/json");
  assert.ok(!url.includes(KULCS), "a kulcs nem kerülhet az URL-be");
});

test("GET-nél nincs törzs és nincs Content-Type", async () => {
  const f = hamisFetch();
  await callClientBoost("/agent-api/whoami", { config: BEALLITAS, fetchImpl: f });

  const { init } = f.hivasok[0];
  assert.equal(init.body, undefined);
  assert.equal(init.headers["Content-Type"], undefined);
});

test("POST-nál a törzs JSON, és az Idempotency-Key átmegy", async () => {
  const f = hamisFetch();
  await callClientBoost("/agent-api/intake", {
    config: BEALLITAS,
    fetchImpl: f,
    method: "POST",
    body: { proba: 1 },
    idempotencyKey: "kulcs-42",
  });

  const { init } = f.hivasok[0];
  assert.equal(init.method, "POST");
  assert.equal(init.body, '{"proba":1}');
  assert.equal(init.headers["Content-Type"], "application/json");
  assert.equal(init.headers["Idempotency-Key"], "kulcs-42");
});

test("Idempotency-Key nélkül nem tesz oda üres fejlécet", async () => {
  const f = hamisFetch();
  await callClientBoost("/agent-api/intake", { config: BEALLITAS, fetchImpl: f, method: "POST", body: {} });
  assert.equal(f.hivasok[0].init.headers["Idempotency-Key"], undefined);
});

test("perjel nélküli útvonalat elutasít", async () => {
  await assert.rejects(
    () => callClientBoost("agent-api/whoami", { config: BEALLITAS, fetchImpl: hamisFetch() }),
    ClientBoostConfigError,
  );
});

// --- hibák ------------------------------------------------------------------

test("a 401-et állapotkóddal és szerver-hibakóddal adja vissza", async () => {
  const f = hamisFetch({
    status: 401,
    torzs: '{"statusCode":401,"code":"AGENT_API_UNAUTHORIZED","message":"Unauthorized"}',
  });

  await assert.rejects(
    () => callClientBoost("/agent-api/whoami", { config: BEALLITAS, fetchImpl: f }),
    (hiba) =>
      hiba instanceof ClientBoostApiError &&
      hiba.status === 401 &&
      hiba.code === "AGENT_API_UNAUTHORIZED",
  );
});

test("a hibaszöveg nem idézi a válasz törzsét - az visszaidézhetne személyes adatot", async () => {
  const f = hamisFetch({
    status: 422,
    torzs: '{"code":"VALIDATION","message":"invalid","field":"owners[0].address","value":"Minta utca 1."}',
  });

  await assert.rejects(
    () => callClientBoost("/agent-api/intake", { config: BEALLITAS, fetchImpl: f, method: "POST", body: {} }),
    (hiba) => {
      assert.ok(!hiba.message.includes("Minta utca"), "a törzs értéke nem kerülhet a hibaszövegbe");
      assert.ok(!hiba.message.includes("owners[0]"), "a mezőnév sem kerülhet a hibaszövegbe");
      assert.equal(hiba.code, "VALIDATION");
      return true;
    },
  );
});

test("a hibaszöveg soha nem tartalmazza a kulcsot", async () => {
  const f = hamisFetch({ status: 403, torzs: '{"code":"FORBIDDEN"}' });
  await assert.rejects(
    () => callClientBoost("/agent-api/whoami", { config: BEALLITAS, fetchImpl: f }),
    (hiba) => !hiba.message.includes(KULCS) && !String(hiba.stack).includes(KULCS),
  );
});

test("elérhetetlen szervernél beszédes hibakódot ad, nem nyers hálózati hibát", async () => {
  const f = async () => {
    throw new TypeError("fetch failed");
  };
  await assert.rejects(
    () => callClientBoost("/agent-api/whoami", { config: BEALLITAS, fetchImpl: f }),
    (hiba) => hiba instanceof ClientBoostApiError && hiba.code === "CLIENTBOOST_UNREACHABLE",
  );
});

test("van alapértelmezett időtúllépés, tehát egy néma szerver nem akasztja meg a kérést", () => {
  assert.ok(CLIENTBOOST_DEFAULT_TIMEOUT_MS > 0 && CLIENTBOOST_DEFAULT_TIMEOUT_MS <= 30_000);
});

// --- végpont ----------------------------------------------------------------

test("a whoami GET-tel a saját útvonalára megy", async () => {
  const f = hamisFetch({ torzs: '{"tenantId":"t1","scopes":["intake:create"]}' });
  const eredmeny = await clientboostWhoami({ config: BEALLITAS, fetchImpl: f });

  assert.equal(f.hivasok[0].url, `https://pelda.invalid${CLIENTBOOST_WHOAMI_PATH}`);
  assert.equal(f.hivasok[0].init.method, "GET");
  assert.deepEqual(eredmeny.scopes, ["intake:create"]);
});

// --- forrás-őrök ------------------------------------------------------------

const FORRAS = readFileSync(new URL("../src/lib/clientboost-api.ts", import.meta.url), "utf8");

test("a modulban nincs NEXT_PUBLIC_ tartalék - azt a Next a kliens-csomagba fordítaná", () => {
  const kodsorok = FORRAS.split("\n").filter((sor) => !sor.trimStart().startsWith("*"));
  assert.doesNotMatch(kodsorok.join("\n"), /process\.env\.NEXT_PUBLIC_/);
});

test("a modul nem naplóz: a kérés törzse és a kulcs nem kerülhet a naplóba", () => {
  assert.doesNotMatch(FORRAS, /console\.(log|warn|error|info|debug)\(/);
});

test("a forrás nem naplóz és nem tükrözi vissza a kérés törzsét", () => {
  // Ez a BOTLASZTÓ utódja. Amíg az intake-hívások nem voltak megírva, a teszt azt őrizte, hogy ne
  // kerüljenek be észrevétlenül. 2026-12-04-én a gazda engedélyével megíródtak, az éles hoszttal
  // és kulccsal együtt. A garancia viszont marad: ezek valódi ügyfél-adatot küldenek ki, ezért a
  // kérés törzse sehol nem szivároghat ki naplóba vagy hibaüzenetbe.
  assert.doesNotMatch(FORRAS, /console\.(log|warn|error|info|debug)\(/);
  assert.match(FORRAS, /\/agent-api\/intake/, "az intake-hívások ebben a fájlban vannak");
});

// --- az adatbekérés négy lépése ---------------------------------------------

import {
  clientboostCreateIntake,
  clientboostFinalizeFile,
  clientboostRequestUpload,
  clientboostSubmitIntake,
  clientboostUploadFile,
} from "../src/lib/clientboost-api.ts";

describe("a bekérés létrehozása", () => {
  it("Idempotency-Key NÉLKÜL meg sem próbálja - két bekérés jönne létre ugyanarról az ügyfélről", async () => {
    const f = hamisFetch();
    await assert.rejects(() => clientboostCreateIntake({ data: {} }, "", { config: BEALLITAS, fetchImpl: f }), ClientBoostConfigError);
    assert.equal(f.hivasok.length, 0, "el sem indult a hálózati hívás");
  });

  it("a kulcs hosszát is ellenőrzi, mielőtt kimegy", async () => {
    await assert.rejects(
      () => clientboostCreateIntake({ data: {} }, "x".repeat(129), { config: BEALLITAS, fetchImpl: hamisFetch() }),
      ClientBoostConfigError,
    );
  });

  it("a kulcsot fejlécben küldi, a törzset JSON-ként", async () => {
    const f = hamisFetch({ torzs: '{"id":"abc","state":"DRAFT","created":true}' });
    const e = await clientboostCreateIntake({ data: { company: { name: "Teszt Kft." } } }, "beadvany-42", {
      config: BEALLITAS,
      fetchImpl: f,
    });
    assert.equal(e.id, "abc");
    assert.equal(e.created, true);
    assert.equal(f.hivasok[0].init.headers["Idempotency-Key"], "beadvany-42");
    assert.equal(f.hivasok[0].url, "https://pelda.invalid/agent-api/intake");
    assert.match(f.hivasok[0].init.body, /Teszt Kft\./);
  });
});

describe("a fájlok útja", () => {
  it("a feltöltő jegy kérése a bekérés alá megy, és levágja a túl hosszú nevet", async () => {
    const f = hamisFetch({ torzs: '{"fileId":"f1","uploadUrl":"https://tarhely.invalid/x"}' });
    const jegy = await clientboostRequestUpload("i-1", { slot: "ID_FRONT", fileName: "a".repeat(300), contentType: "image/jpeg", contentLength: 1000 }, { config: BEALLITAS, fetchImpl: f });
    assert.equal(jegy.uploadUrl, "https://tarhely.invalid/x");
    assert.match(f.hivasok[0].url, /\/agent-api\/intake\/i-1\/files$/);
    assert.equal(JSON.parse(f.hivasok[0].init.body).fileName.length, 255);
  });

  it("a fájl feltöltésekor a MI kulcsunk nem megy el a tárhelyre", async () => {
    const hivasok = [];
    const f = async (url, init) => { hivasok.push({ url, init }); return new Response("", { status: 200 }); };
    await clientboostUploadFile("https://tarhely.invalid/alairt", new Uint8Array([1, 2, 3]), "image/jpeg", f);
    const fejlecek = JSON.stringify(hivasok[0].init.headers);
    assert.equal(hivasok[0].init.method, "PUT");
    assert.ok(!fejlecek.includes("Authorization"), "az aláírt URL-re nem küldünk hitelesítő fejlécet");
    assert.ok(!JSON.stringify(hivasok[0]).includes(KULCS), "a kulcs sehogy sem kerülhet a tárhely felé");
  });

  it("a lezárás a fájl alá megy, törzs nélkül", async () => {
    const f = hamisFetch();
    await clientboostFinalizeFile("i-1", "f-1", { config: BEALLITAS, fetchImpl: f });
    assert.match(f.hivasok[0].url, /\/agent-api\/intake\/i-1\/files\/f-1\/finalize$/);
    assert.equal(f.hivasok[0].init.body, undefined);
  });
});

describe("a beküldés", () => {
  it("elfogadás-bizonyíték nélkül meg sem próbálja", async () => {
    const f = hamisFetch();
    await assert.rejects(
      () => clientboostSubmitIntake("i-1", { acceptedAt: "", acceptedTextVersion: "aszf-2026-11" }, { config: BEALLITAS, fetchImpl: f }),
      ClientBoostConfigError,
    );
    assert.equal(f.hivasok.length, 0);
  });

  it("a szövegverzió alakját is ellenőrzi, mert a szerver 400-at adna", async () => {
    await assert.rejects(
      () => clientboostSubmitIntake("i-1", { acceptedAt: "2026-12-04T10:00:00Z", acceptedTextVersion: "ÁSZF 2026/11" }, { config: BEALLITAS, fetchImpl: hamisFetch() }),
      ClientBoostConfigError,
    );
  });

  it("helyes adattal kimegy, a bizonyítékkal együtt", async () => {
    const f = hamisFetch();
    await clientboostSubmitIntake("i-1", { acceptedAt: "2026-12-04T10:00:00Z", acceptedTextVersion: "aszf-2026-11" }, { config: BEALLITAS, fetchImpl: f });
    const torzs = JSON.parse(f.hivasok[0].init.body);
    assert.equal(torzs.acceptedAt, "2026-12-04T10:00:00Z");
    assert.equal(torzs.acceptedTextVersion, "aszf-2026-11");
  });
});

describe("a hibatörzsből átvett mezőnevek", () => {
  const hibasValasz = (torzs) => async () => ({
    ok: false,
    status: 400,
    text: async () => JSON.stringify(torzs),
    headers: new Map(),
  });

  const config = { baseUrl: "https://pelda.invalid", apiKey: "sszk_teszt_kulcs_123456" };

  it("a mezőnév-útvonalakat átveszi: enélkül csak annyit látnánk, hogy »hiányos«", async () => {
    await assert.rejects(
      () =>
        callClientBoost("/agent-api/intake/x/submit", {
          method: "POST",
          config,
          fetchImpl: hibasValasz({ code: "INTAKE_INCOMPLETE", fields: ["beneficialOwners[1].birthDate", "actingPerson.documentNumber"] }),
        }),
      (e) => {
        assert.deepEqual(e.fields, ["beneficialOwners[1].birthDate", "actingPerson.documentNumber"]);
        assert.match(e.message, /hibás vagy ismeretlen mező/);
        return true;
      },
    );
  });

  it("szabad szöveget NEM vesz át: az visszaidézhetné a beküldött ügyfél-adatot", async () => {
    await assert.rejects(
      () =>
        callClientBoost("/agent-api/intake/x/submit", {
          method: "POST",
          config,
          fetchImpl: hibasValasz({ code: "INTAKE_INVALID_INPUT", fields: ["a 'Kovács János' nevű tulajdonos lakcíme hibás"] }),
        }),
      (e) => {
        assert.deepEqual(e.fields, []);
        assert.equal(/Kovács/.test(e.message), false);
        return true;
      },
    );
  });

  it("mezőlista nélküli hibánál üres marad", async () => {
    await assert.rejects(
      () => callClientBoost("/agent-api/intake", { method: "POST", config, fetchImpl: hibasValasz({ code: "INTAKE_INVALID_INPUT" }) }),
      (e) => e.fields.length === 0,
    );
  });
});
