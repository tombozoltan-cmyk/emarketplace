import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  CLIENTBOOST_ROUNDS_SHARES,
  allowedFileUrl,
  handoverAcceptance,
  handoverFilePlan,
  idempotencyKeyFor,
  payloadFingerprint,
  shareRoundingWarnings,
  stableStringify,
} from "../src/lib/clientboost-handover.ts";

// Minden adat kitalált: nincs benne valódi személy, valódi cég és valódi fájl.

const tarhely = (nev) =>
  `https://firebasestorage.googleapis.com/v0/b/emarketplace-8aab1.firebasestorage.app/o/contracts%2Fabc%2F${nev}?alt=media&token=11111111-2222-3333-4444-555555555555`;

describe("a fájl-URL korlátja", () => {
  it("a saját tárhelyünket elfogadja", () => {
    assert.equal(allowedFileUrl(tarhely("szemelyi-elo.jpg")), true);
    assert.equal(allowedFileUrl("https://emarketplace-8aab1.firebasestorage.app/akarmi.pdf"), true);
  });

  it("idegen hosztot NEM fogad el - különben a szervert idegen címek letöltésére lehetne használni", () => {
    assert.equal(allowedFileUrl("https://pelda.hu/akarmi.pdf"), false);
    // A belső címek a leglényegesebbek: egy felhő-metaadat végpont kulcsokat adna ki.
    assert.equal(allowedFileUrl("https://169.254.169.254/computeMetadata/v1/"), false);
    assert.equal(allowedFileUrl("http://127.0.0.1:8080/belso"), false);
  });

  it("http-t nem fogad el, és az értelmezhetetlen URL-en nem hasal el", () => {
    assert.equal(allowedFileUrl("http://firebasestorage.googleapis.com/x"), false);
    assert.equal(allowedFileUrl("ez nem url"), false);
    assert.equal(allowedFileUrl(""), false);
  });

  it("a hoszt-végi egyezést nem téveszti össze a hoszttal", () => {
    assert.equal(allowedFileUrl("https://firebasestorage.googleapis.com.pelda.hu/x"), false);
  });
});

describe("a fájlok hozzárendelése a ClientBoost helyeihez", () => {
  it("a személyi elő- és hátlapja, a lakcímkártya és a cégkivonat a helyére megy", () => {
    const { files } = handoverFilePlan(
      {
        idFront: tarhely("elo.jpg"),
        idBack: tarhely("hat.jpg"),
        addressCard: tarhely("lakcim.jpg"),
        companyExtract: tarhely("cegkivonat.pdf"),
      },
      { idFront: "contracts/abc/elo.jpg" },
    );
    assert.deepEqual(
      files.map((f) => f.slot),
      ["ID_FRONT", "ID_BACK", "ADDRESS_CARD", "OTHER"],
    );
    assert.equal(files[0].fileName, "elo.jpg");
    // Útvonal nélkül a letöltési URL-ből olvassa ki a nevet.
    assert.equal(files[1].fileName, "hat.jpg");
  });

  it("útlevél a személyi helyére megy, ha személyi nincs - de nem szorítja ki, ha van", () => {
    const csakUtlevel = handoverFilePlan({ passport: tarhely("utlevel.jpg") }, {});
    assert.equal(csakUtlevel.files[0].slot, "ID_FRONT");

    const mindketto = handoverFilePlan({ idFront: tarhely("elo.jpg"), passport: tarhely("utlevel.jpg") }, {});
    assert.deepEqual(
      mindketto.files.map((f) => f.slot),
      ["ID_FRONT", "OTHER"],
    );
  });

  it("az idegen hosztra mutató fájlt kihagyja, és meg is mondja", () => {
    const { files, problems } = handoverFilePlan({ idFront: "https://pelda.hu/elo.jpg", idBack: tarhely("hat.jpg") }, {});
    assert.deepEqual(
      files.map((f) => f.slot),
      ["ID_BACK"],
    );
    assert.ok(problems.some((p) => /nem a saját tárhelyünkre/.test(p.message)));
  });

  it("szól, ha egyetlen fájl sincs, és ha több mint 12 van", () => {
    assert.ok(handoverFilePlan(undefined, undefined).problems.some((p) => /egyetlen okmánymásolat sincs/.test(p.message)));
    const sok = handoverFilePlan({ otherDocuments: Array.from({ length: 13 }, (_, i) => tarhely(`e${i}.pdf`)) }, {});
    assert.ok(sok.problems.some((p) => /legfeljebb 12/.test(p.message)));
  });
});

describe("az elfogadás bizonyítéka", () => {
  const most = new Date("2026-12-04T12:00:00Z");

  it("az ügyfél SAJÁT elfogadását adja át, a verzióval", () => {
    const { acceptance, problems } = handoverAcceptance(
      { acceptedAt: new Date("2026-12-01T10:00:00Z"), termsVersion: "terms-v3.0-2026-01-01" },
      most,
    );
    assert.deepEqual(acceptance, { acceptedAt: "2026-12-01T10:00:00.000Z", acceptedTextVersion: "terms-v3.0-2026-01-01" });
    assert.deepEqual(problems, []);
  });

  it("30 napnál régebbi elfogadásnál NEM talál ki mai dátumot, hanem szól", () => {
    const { acceptance, problems } = handoverAcceptance(
      { acceptedAt: new Date("2026-09-01T10:00:00Z"), termsVersion: "terms-v3.0-2026-01-01" },
      most,
    );
    // Az időbélyeg az ügyfél valódi elfogadása marad - a hamis "ma" egy nem megtörtént elfogadást rögzítene.
    assert.equal(acceptance.acceptedAt, "2026-09-01T10:00:00.000Z");
    assert.ok(problems.some((p) => /30 napnál régebbit nem fogad el/.test(p.message)));
  });

  it("elfogadás nélkül nincs mit beküldeni", () => {
    const { acceptance, problems } = handoverAcceptance(undefined, most);
    assert.equal(acceptance, undefined);
    assert.equal(problems.length, 2);
  });

  it("a ClientBoost által nem engedett verzió-jelölést elutasítja", () => {
    const { acceptance, problems } = handoverAcceptance({ acceptedAt: most, termsVersion: "ÁSZF 3.0 (2026)" }, most);
    assert.equal(acceptance, undefined);
    assert.ok(problems.some((p) => /verzió-jelölést/.test(p.message)));
  });
});

describe("az idempotencia-kulcs", () => {
  const torzs = { data: { company: { name: "Teszt Kft." }, beneficialOwners: [{ name: "Teszt Ember" }] } };

  it("kulcs-sorrendtől független: ugyanaz az adat ugyanazt a kulcsot adja", () => {
    const a = { x: 1, y: { b: 2, a: [3, 4] } };
    const b = { y: { a: [3, 4], b: 2 }, x: 1 };
    assert.equal(stableStringify(a), stableStringify(b));
    assert.equal(idempotencyKeyFor("abc", a), idempotencyKeyFor("abc", b));
  });

  it("ugyanaz az adat ugyanazt adja, más adat mást - így a dupla kattintás nem hoz két bekérést", () => {
    assert.equal(idempotencyKeyFor("abc123", torzs), idempotencyKeyFor("abc123", torzs));
    const masik = { data: { ...torzs.data, company: { name: "Más Kft." } } };
    assert.notEqual(idempotencyKeyFor("abc123", torzs), idempotencyKeyFor("abc123", masik));
  });

  it("más beadvány más kulcsot kap", () => {
    assert.notEqual(idempotencyKeyFor("abc123", torzs), idempotencyKeyFor("def456", torzs));
  });

  it("legfeljebb 128 karakter, és csak a szerver által engedett jelek", () => {
    const kulcs = idempotencyKeyFor("a".repeat(400) + "/../#?", torzs);
    assert.ok(kulcs.length <= 128);
    assert.match(kulcs, /^[A-Za-z0-9._:-]+$/);
  });

  it("azonosító nélkül sem ad üres kulcsot - a szerver kötelezőnek kéri", () => {
    assert.match(idempotencyKeyFor("", torzs), /^em-nincs-azonosito-/);
  });

  it("a lenyomat a mélyben lévő eltérést is észreveszi", () => {
    const egyik = { a: [{ p: 1 }, { p: 2 }] };
    const masik = { a: [{ p: 1 }, { p: 3 }] };
    assert.notEqual(payloadFingerprint(egyik), payloadFingerprint(masik));
  });
});

describe("a fogadó oldal kerekítése (ideiglenes, 2026-12-04 óta)", () => {
  it("tört aránynál szól, és megmondja, mi lesz belőle a jóváhagyás után", () => {
    const uzenetek = shareRoundingWarnings([{ name: "Mögöttes Mária", effectiveShare: 27.5 }]);
    assert.equal(uzenetek.length, 1);
    assert.match(uzenetek[0].message, /27,5%/);
    assert.match(uzenetek[0].message, /28%/);
  });

  it("egész aránynál és ismeretlen aránynál hallgat - nincs mit helyesbíteni", () => {
    assert.deepEqual(
      shareRoundingWarnings([
        { name: "Egész Elek", effectiveShare: 50 },
        { name: "Ismeretlen Ilona", effectiveShare: null },
      ]),
      [],
    );
  });

  it("a kapcsoló kézzel kapcsolódik ki, nem dátum szerint", () => {
    // Ha a javításuk csúszik, a néma elhallgatás rosszabb lenne, mint a felesleges szó.
    assert.equal(typeof CLIENTBOOST_ROUNDS_SHARES, "boolean");
  });

  it("NEM kerekítünk előre: a mi oldalunkon a pontos arány a helyes adat", () => {
    const forras = readFileSync(new URL("../src/lib/clientboost-handover.ts", import.meta.url), "utf8");
    // Csak a figyelmeztetés szövegében szerepelhet kerekítés, a leképezésben nem.
    assert.equal(/Math\.round\(/.test(readFileSync(new URL("../src/lib/clientboost-intake.ts", import.meta.url), "utf8")), false);
    assert.ok(forras.includes("CLIENTBOOST_ROUNDS_SHARES"));
  });
});
