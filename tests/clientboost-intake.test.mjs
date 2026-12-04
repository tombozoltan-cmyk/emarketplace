import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildIntakePayload,
  documentTypeOf,
  interestTypeOf,
  pepAnswered,
  splitAddress,
} from "../src/lib/clientboost-intake.ts";

// A ClientBoost mezőszintű szerződése (2026-11-27, kiegészítve 11-28-án) szerint.
// Minden adat kitalált: nincs benne valódi személy és valódi cég.

const NEM = { isPep: false, isPepRelative: false, isPepAssociate: false };
const szemely = (extra = {}) => ({
  birthName: "Teszt Elemér",
  nationality: "Magyar",
  birthPlace: "Tesztváros",
  birthDate: "1980-02-03",
  address: "1234 Tesztváros, Példa utca 1.",
  ...extra,
});

const alap = (extra = {}) => ({
  companyFullName: "Teszt Próba Kft.",
  company: { isNew: false, taxNumber: "12345678-2-42", mainActivity: "Programozás" },
  seat: "1064 Budapest, Izabella utca 68/b.",
  contact: { fullName: "Teszt Kapcsolat", email: "teszt@example.com", phone: "+36 30 123 4567" },
  members: [{ name: "Közvetlen Tag", ownershipPercentage: 50, isManagingDirector: true }],
  beneficialOwners: [{ name: "Közvetlen Tag", effectiveShare: 50, indirect: false, natural: szemely(), pep: NEM }],
  representative: { fullName: "Közvetlen Tag", idType: "personal_id", idNumber: "123456AB" },
  ...extra,
});

describe("a cím szétszedése", () => {
  it("magyar címet irányítószámra, településre és utcára bont", () => {
    assert.deepEqual(splitAddress("1064 Budapest, Izabella utca 68/b."), {
      zip: "1064",
      city: "Budapest",
      line: "Izabella utca 68/b.",
    });
  });

  it("ismeretlen alakot nem csonkít értelmetlenné, hanem egy sorként adja át", () => {
    assert.deepEqual(splitAddress("Hauptstrasse 12, Wien"), { line: "Hauptstrasse 12, Wien" });
  });

  it("üres címből üres eredmény - nem találunk ki irányítószámot", () => {
    assert.deepEqual(splitAddress(""), {});
  });
});

describe("az okmánytípus leképezése", () => {
  it("a három wizard-típus a ClientBoost enumjára megy", () => {
    assert.equal(documentTypeOf("personal_id"), "ID_CARD");
    assert.equal(documentTypeOf("passport"), "PASSPORT");
    assert.equal(documentTypeOf("drivers_license"), "DRIVING_LICENCE");
  });

  it("ismeretlennél OTHER, nem találgatás", () => {
    assert.equal(documentTypeOf(undefined), "OTHER");
    assert.equal(documentTypeOf("valami_mas"), "OTHER");
  });
});

describe("a tulajdonosi jogcím", () => {
  it("közvetlen tagnál DIRECT_OWNERSHIP", () => {
    assert.equal(interestTypeOf({ name: "x", effectiveShare: 50, indirect: false }), "DIRECT_OWNERSHIP");
  });

  it("a láncon át INDIRECT_OWNERSHIP - NEM SENIOR_OFFICER", () => {
    // A ClientBoost kiemeli: ha a lánc feloldható, a SENIOR_OFFICER rögzített HAMIS adat lenne.
    assert.equal(interestTypeOf({ name: "x", effectiveShare: 30, indirect: true }), "INDIRECT_OWNERSHIP");
  });

  it("a felülírás erősebb: a vezető tisztségviselő és a meghatározó befolyás nem a láncból jön", () => {
    assert.equal(
      interestTypeOf({ name: "x", effectiveShare: null, indirect: false, interestTypeOverride: "SENIOR_OFFICER" }),
      "SENIOR_OFFICER",
    );
    assert.equal(
      interestTypeOf({ name: "x", effectiveShare: 10, indirect: false, interestTypeOverride: "DECISIVE_INFLUENCE" }),
      "DECISIVE_INFLUENCE",
    );
  });
});

describe("a PEP-válasz megléte", () => {
  it("mindhárom kérdésre válasz kell", () => {
    assert.equal(pepAnswered(NEM), true);
    assert.equal(pepAnswered({ isPep: false, isPepRelative: false }), false);
    assert.equal(pepAnswered(undefined), false);
  });
});

describe("a törzs felépítése", () => {
  it("a cég alapadatai a helyükre kerülnek", () => {
    const { payload } = buildIntakePayload(alap());
    const c = payload.data.company;
    assert.equal(c.kind, "EXISTING");
    assert.equal(c.name, "Teszt Próba Kft.");
    assert.equal(c.taxNumber, "12345678-2-42");
    assert.deepEqual(c.seat, { zip: "1064", city: "Budapest", line: "Izabella utca 68/b." });
  });

  it("alakuló cégnél FORMING", () => {
    const { payload } = buildIntakePayload(alap({ company: { isNew: true } }));
    assert.equal(payload.data.company.kind, "FORMING");
  });

  it("a JOGI SZEMÉLY tag a members[]-be megy, a beneficialOwners[]-be NEM", () => {
    // Ez a szerződés leggyakrabban kevert pontja.
    const { payload } = buildIntakePayload(
      alap({
        members: [
          { name: "Közvetlen Tag", ownershipPercentage: 50, isManagingDirector: true },
          { name: "Anya Holding Kft.", ownershipPercentage: 50, isManagingDirector: false },
        ],
        beneficialOwners: [
          { name: "Közvetlen Tag", effectiveShare: 50, indirect: false, natural: szemely(), pep: NEM },
          { name: "Lánc Mögötti", effectiveShare: 50, indirect: true, natural: szemely(), pep: NEM },
        ],
      }),
    );
    const tagok = payload.data.company.members.map((m) => m.name);
    const ttk = payload.data.beneficialOwners.map((b) => b.name);
    assert.ok(tagok.includes("Anya Holding Kft."), "a tagcég a members[]-ben van");
    assert.ok(!ttk.includes("Anya Holding Kft."), "a tagcég NEM lehet tényleges tulajdonos");
    assert.ok(ttk.includes("Lánc Mögötti"), "helyette a mögötte álló ember");
    assert.equal(payload.data.beneficialOwners[1].interestType, "INDIRECT_OWNERSHIP");
    assert.equal(payload.data.beneficialOwners[1].ownershipPercentage, 50, "az EFFEKTÍV arány megy át");
  });

  it("a kifejezett 'nem' átmegy, a hiányzó válasz viszont NEM lesz 'nem PEP'", () => {
    const { payload, problems } = buildIntakePayload(
      alap({
        beneficialOwners: [
          { name: "Válaszolt", effectiveShare: 50, indirect: false, natural: szemely(), pep: NEM },
          { name: "Nem Válaszolt", effectiveShare: 50, indirect: false, natural: szemely() },
        ],
      }),
    );
    assert.equal(payload.data.beneficialOwners[0].isPep, false, "a kimondott nem átmegy");
    assert.ok(!("isPep" in payload.data.beneficialOwners[1]), "a hiányzó válasz nem fordul 'false'-ra");
    assert.match(problems.map((p) => p.message).join(" "), /INTAKE_INCOMPLETE/);
  });

  it("az eljáró személy indexe összeköti, ha ő maga is tényleges tulajdonos", () => {
    const { payload } = buildIntakePayload(alap());
    assert.equal(payload.data.actingPerson.beneficialOwnerIndex, 0);
    assert.equal(payload.data.actingPerson.title, "LEGAL_REPRESENTATIVE");
    assert.equal(payload.data.actingPerson.documentType, "ID_CARD");
  });

  it("ha nem tulajdonos, nincs index - nem mutatunk rossz helyre", () => {
    const { payload } = buildIntakePayload(alap({ representative: { fullName: "Külső Ügyvezető", idType: "passport" } }));
    assert.ok(!("beneficialOwnerIndex" in payload.data.actingPerson));
    assert.equal(payload.data.actingPerson.documentType, "PASSPORT");
  });

  it("üres mezőt nem küldünk ki: a hiány és az üres sztring nem ugyanaz", () => {
    const { payload } = buildIntakePayload(alap({ company: { isNew: false }, contact: {} }));
    assert.ok(!("taxNumber" in payload.data.company));
    assert.ok(!("email" in payload.data.contact));
  });
});

describe("mit mond meg a beküldés előtt", () => {
  it("teljes adatnál nincs akadály", () => {
    assert.deepEqual(buildIntakePayload(alap()).problems, []);
  });

  it("a lánc végén álló embernél megnevezi, mi hiányzik", () => {
    // Ma a láncból csak a NEVET tudjuk - a többi adat az átvilágításnál kerül elő.
    const { problems } = buildIntakePayload(
      alap({ beneficialOwners: [{ name: "Lánc Mögötti", effectiveShare: 50, indirect: true, pep: NEM }] }),
    );
    const szoveg = problems.map((p) => `${p.field}: ${p.message}`).join(" | ");
    assert.match(szoveg, /Lánc Mögötti/);
    assert.match(szoveg, /születési ideje/);
    assert.match(szoveg, /lakcíme/);
  });

  it("szól, ha egyetlen tényleges tulajdonost sem azonosítottunk", () => {
    const { problems } = buildIntakePayload(alap({ beneficialOwners: [] }));
    assert.match(problems.map((p) => p.message).join(" "), /egyetlen tényleges tulajdonost sem/);
  });

  it("a hossz-korlátot betartjuk, mert a szerver hibája nem mondja meg, melyik mező volt hosszú", () => {
    const hosszu = "x".repeat(400);
    const { payload } = buildIntakePayload(alap({ companyFullName: hosszu }));
    assert.equal(payload.data.company.name.length, 255);
  });
});
