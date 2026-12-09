import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildIntakePayload,
  intakeInputFromContract,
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
      line1: "Izabella utca 68/b.",
    });
  });

  it("ismeretlen alakot nem csonkít értelmetlenné, hanem egy sorként adja át", () => {
    assert.deepEqual(splitAddress("Hauptstrasse 12, Wien"), { line1: "Hauptstrasse 12, Wien" });
  });

  it("üres címből üres eredmény - nem találunk ki irányítószámot", () => {
    assert.deepEqual(splitAddress(""), {});
  });

  it("a mező neve line1, nem line - különben a beküldés 400-zal elbukik", () => {
    // A ClientBoost ugyanazt a mezőt két néven ismeri: kiolvasásnál `line`, BEKÜLDÉSNÉL `line1`.
    // A beküldés forbidNonWhitelisted módban validál, tehát a `line` nem elnézett többlet, hanem
    // azonnali 400 - 2026-12-09-én egy valódi átadás bukott el rajta.
    const kulcsok = Object.keys(splitAddress("1064 Budapest, Izabella utca 68/b.")).sort();
    assert.deepEqual(kulcsok, ["city", "line1", "zip"]);
    assert.equal(kulcsok.includes("line"), false);
  });

  it("a beküldött törzsben is line1 áll a székhelynél", () => {
    const { payload } = buildIntakePayload(alap());
    assert.deepEqual(Object.keys(payload.data.company.seat).sort(), ["city", "line1", "zip"]);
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
    assert.deepEqual(c.seat, { zip: "1064", city: "Budapest", line1: "Izabella utca 68/b." });
  });

  it("az idRenewal szekciót SOHA nem küldjük - a gépi úton tiltott", () => {
    // A ClientBoostban létezik `data.idRenewal`, de a gépi beküldésből SZÁNDÉKOSAN tiltott: nem
    // "ismeretlen mező" hibát ad, hanem külön elutasítást ("This section cannot be set").
    // Mérte a ClientBoostot vivő session a saját kódjukon, 2026-12-09. Ha egyszer lesz nálunk
    // okmány-megújítási adat, ez a próba emlékeztet rá, hogy nem ezen az úton megy át.
    const { payload } = buildIntakePayload(alap());
    assert.equal("idRenewal" in payload.data, false);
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

// ---------------------------------------------------------------------------------------------
// A beadványból az intake bemenete: KI megy át tényleges tulajdonosként
// ---------------------------------------------------------------------------------------------

const szemelyAdat = (nev, extra = {}) => ({
  fullName: nev,
  birthName: nev,
  nationality: "magyar",
  birthPlace: "Tesztváros",
  birthDate: "1980-02-03",
  address: "1234 Tesztváros, Példa utca 1.",
  idType: "personal_id",
  idNumber: "123456AB",
  ...extra,
});

const beadvany = (extra = {}) => ({
  company: { isNew: false, name: "Teszt Próba", legalForm: "kft", taxNumber: "12345678-2-42", mainActivity: "Programozás" },
  contact: { fullName: "Teszt Kapcsolat", email: "teszt@example.com", phone: "+36 30 123 4567" },
  owners: [{ type: "natural", ownershipPercent: 100, natural: szemelyAdat("Kovács János"), pep: NEM }],
  representative: szemelyAdat("Kovács János"),
  ...extra,
});

describe("a beadványból az intake bemenete", () => {
  it("a cégnevet a cégformával együtt adja át, ahogy az iratok is", () => {
    const { input } = intakeInputFromContract(beadvany());
    assert.equal(input.companyFullName, "Teszt Próba Kft.");
    assert.equal(input.seat, "1064 Budapest, Izabella utca 68/b.");
  });

  it("a jogi személy tag a members-be megy a saját nevén, a tényleges tulajdonos a mögötte álló ember", () => {
    const { input, problems } = intakeInputFromContract(
      beadvany({
        owners: [
          {
            type: "legal",
            ownershipPercent: 100,
            legal: {
              companyName: "Anya Holding Kft.",
              owners: [{ type: "natural", ownershipPercent: 60, name: "Mögöttes Mária", pep: NEM }],
            },
          },
        ],
        representative: szemelyAdat("Ügyvezető Ödön"),
      }),
    );

    assert.deepEqual(input.members, [
      // Az `isLegalEntity` a megjegyzéshez kell, a beküldött törzsbe nem megy bele.
      { name: "Anya Holding Kft.", ownershipPercentage: 100, isManagingDirector: false, isLegalEntity: true },
    ]);
    assert.equal(input.beneficialOwners.length, 1);
    assert.equal(input.beneficialOwners[0].name, "Mögöttes Mária");
    assert.equal(input.beneficialOwners[0].indirect, true);
    // Ptk. 8:2. § (4): a 60% meghaladja a felét, ezért a köztes cég 100%-a TELJES EGÉSZÉBEN átszáll.
    assert.equal(input.beneficialOwners[0].effectiveShare, 100);
    assert.equal(interestTypeOf(input.beneficialOwners[0]), "INDIRECT_OWNERSHIP");
    // Az ügyvezető NEM lép a helyére, mert a lánc feloldható volt.
    assert.ok(!input.beneficialOwners.some((b) => b.name === "Ügyvezető Ödön"));
    assert.deepEqual(problems, []);
  });

  it("25%-os tag nélkül, nyitott ág nélkül a vezető tisztségviselő megy át SENIOR_OFFICER jogcímmel", () => {
    const { input } = intakeInputFromContract(
      beadvany({
        owners: [
          { type: "natural", ownershipPercent: 20, natural: szemelyAdat("Kis Tag Egy"), pep: NEM },
          { type: "natural", ownershipPercent: 20, natural: szemelyAdat("Kis Tag Kettő"), pep: NEM },
        ],
        representative: szemelyAdat("Ügyvezető Ödön"),
        representativePep: NEM,
      }),
    );

    assert.equal(input.beneficialOwners.length, 1);
    assert.equal(input.beneficialOwners[0].name, "Ügyvezető Ödön");
    assert.equal(interestTypeOf(input.beneficialOwners[0]), "SENIOR_OFFICER");
    assert.equal(input.beneficialOwners[0].natural.birthDate, "1980-02-03");
  });

  it("NYITOTT ÁGNÁL senkit nem ad át - a vezető tisztségviselő nem léphet a helyére", () => {
    const { input, problems } = intakeInputFromContract(
      beadvany({
        owners: [
          {
            type: "legal",
            ownershipPercent: 100,
            legal: { companyName: "Tőzsdei Anyacég Nyrt.", listed: true },
          },
        ],
        representative: szemelyAdat("Ügyvezető Ödön"),
        representativePep: NEM,
      }),
    );

    assert.deepEqual(input.beneficialOwners, []);
    assert.ok(
      problems.some((p) => p.field === "beneficialOwners" && /nem léphet a helyére/.test(p.message)),
      `a nyitott ágat jelezni kell: ${JSON.stringify(problems)}`,
    );
  });

  it("a tag ügyvezetőként csak akkor jelölt, ha a neve megegyezik a képviselőével", () => {
    const { input } = intakeInputFromContract(
      beadvany({
        owners: [
          { type: "natural", ownershipPercent: 50, natural: szemelyAdat("  kovács   JÁNOS "), pep: NEM },
          { type: "natural", ownershipPercent: 50, natural: szemelyAdat("Másik Ember"), pep: NEM },
        ],
        representative: szemelyAdat("Kovács János"),
      }),
    );
    assert.equal(input.members[0].isManagingDirector, true);
    assert.equal(input.members[1].isManagingDirector, false);
  });

  it("a hiányzó PEP-válasz nem lesz csendben »nem PEP«", () => {
    const { input } = intakeInputFromContract(
      beadvany({ owners: [{ type: "natural", ownershipPercent: 100, natural: szemelyAdat("Kovács János") }] }),
    );
    const { payload, problems } = buildIntakePayload(input);
    assert.equal("isPep" in payload.data.beneficialOwners[0], false);
    assert.ok(problems.some((p) => /INTAKE_INCOMPLETE/.test(p.message)));
  });

  it("a 25% alatti meghatározó befolyást jelzi, mert az adatait az űrlap nem kéri be", () => {
    const { problems } = intakeInputFromContract(
      beadvany({ decisiveInfluence: { exists: true, details: "vétójog a társasági szerződésben" } }),
    );
    assert.ok(
      problems.some((p) => p.field === "decisiveInfluence" && /kézzel kell felvenni/.test(p.message)),
      `a meghatározó befolyást jelezni kell: ${JSON.stringify(problems)}`,
    );
  });

  it("a sztringként tárolt arányt átszámolja, az értelmezhetetlent nem nullázza", () => {
    const { input } = intakeInputFromContract(
      beadvany({
        owners: [
          { type: "natural", ownershipPercent: "60", natural: szemelyAdat("Egyik Ember"), pep: NEM },
          { type: "natural", ownershipPercent: "", natural: szemelyAdat("Másik Ember"), pep: NEM },
        ],
      }),
    );
    assert.equal(input.members[0].ownershipPercentage, 60);
    assert.equal(input.members[1].ownershipPercentage, null);
    const { payload } = buildIntakePayload(input);
    assert.equal("ownershipPercentage" in payload.data.company.members[1], false);
  });
});

// ---------------------------------------------------------------------------------------------
// A beküldés követelményei (Karmester, 2026-12-04, a ClientBoost szerver-kódjából)
// ---------------------------------------------------------------------------------------------

describe("a beküldés követelményei tényleges tulajdonosonként", () => {
  const hianyos = (natural, extra = {}) => ({
    name: "Teszt Ember",
    effectiveShare: 50,
    indirect: false,
    natural,
    pep: NEM,
    ...extra,
  });

  it("a hiányzó állampolgárságot és születési helyet is jelzi, nem csak a dátumot és a lakcímet", () => {
    const { problems } = buildIntakePayload(alap({ beneficialOwners: [hianyos({ birthDate: "1980-02-03", address: "1234 Tesztváros, Példa utca 1." })] }));
    assert.ok(problems.some((p) => /állampolgársága/.test(p.message)));
    assert.ok(problems.some((p) => /születési helye/.test(p.message)));
  });

  it("a tulajdoni jogcímhez arány kell: a hiányzó arányt jelzi", () => {
    const { problems } = buildIntakePayload(alap({ beneficialOwners: [hianyos(szemely(), { effectiveShare: null })] }));
    assert.ok(problems.some((p) => /DIRECT_OWNERSHIP jogcímhez arány kell/.test(p.message)));
  });

  it("a 0% és a 100% feletti arány nem érvényes (0 < p <= 100)", () => {
    const nulla = buildIntakePayload(alap({ beneficialOwners: [hianyos(szemely(), { effectiveShare: 0 })] }));
    assert.ok(nulla.problems.some((p) => /nem esik a 0-100 tartományba/.test(p.message)));
    const sok = buildIntakePayload(alap({ beneficialOwners: [hianyos(szemely(), { effectiveShare: 120 })] }));
    assert.ok(sok.problems.some((p) => /nem esik a 0-100 tartományba/.test(p.message)));
    const jo = buildIntakePayload(alap({ beneficialOwners: [hianyos(szemely(), { effectiveShare: 100 })] }));
    assert.equal(jo.problems.some((p) => /tartományba/.test(p.message)), false);
  });

  it("a vezető tisztségviselőnél NINCS arány, és ez nem hiány", () => {
    const { payload, problems } = buildIntakePayload(
      alap({
        beneficialOwners: [hianyos(szemely(), { effectiveShare: null, interestTypeOverride: "SENIOR_OFFICER" })],
      }),
    );
    assert.equal("ownershipPercentage" in payload.data.beneficialOwners[0], false);
    assert.equal(problems.some((p) => /arány/.test(p.message)), false);
  });

  it("az eljáró személy okmányszáma nélkül a beküldés elhasal - ezt előre megmondjuk", () => {
    const { problems } = buildIntakePayload(alap({ representative: { fullName: "Közvetlen Tag", idType: "personal_id" } }));
    assert.ok(problems.some((p) => p.field === "actingPerson" && /okmányszáma/.test(p.message)));
  });

  it("a darabszám-korlátokat előre jelzi: 30 tag és 10 tényleges tulajdonos", () => {
    const sokTag = buildIntakePayload(
      alap({ members: Array.from({ length: 31 }, (_, i) => ({ name: `Tag ${i}`, ownershipPercentage: 1, isManagingDirector: false })) }),
    );
    assert.ok(sokTag.problems.some((p) => p.field === "company.members" && /legfeljebb 30/.test(p.message)));

    const sokTT = buildIntakePayload(
      alap({
        beneficialOwners: Array.from({ length: 11 }, (_, i) => ({
          name: `Ember ${i}`,
          effectiveShare: 9,
          indirect: false,
          natural: szemely(),
          pep: NEM,
        })),
      }),
    );
    assert.ok(sokTT.problems.some((p) => p.field === "beneficialOwners" && /legfeljebb 10/.test(p.message)));
  });
});

describe("amit a másik rendszer összevetése miatt küldünk", () => {
  it("az állampolgárság kiírva megy át, nem a wizard kódjával", () => {
    const { payload } = buildIntakePayload(
      alap({ beneficialOwners: [{ name: "Teszt Ember", effectiveShare: 50, indirect: false, natural: szemely({ nationality: "nemet" }), pep: NEM }] }),
    );
    assert.equal(payload.data.beneficialOwners[0].nationality, "Német");
  });

  it("közvetett tulajdonosnál megmondjuk, miért tér el az arány a cégjegyzéktől", () => {
    const { payload } = buildIntakePayload(
      alap({ beneficialOwners: [{ name: "Mögöttes Mária", effectiveShare: 100, indirect: true, natural: szemely(), pep: NEM }] }),
    );
    // A szerver a jogcímet nem nézi az összevetésnél, ezért a közvetett tulajdonosra eltérés-jelzés
    // keletkezik. Ez várt kimenet - a megjegyzés mondja meg az okát.
    assert.match(payload.data.company.registryMismatchNote, /közvetett tulajdonos/);
    assert.ok(payload.data.company.registryMismatchNote.length <= 500);
  });

  it("csak közvetlen, természetes személy tagnál nincs ilyen megjegyzés - nem magyarázunk nem létező eltérést", () => {
    const { payload } = buildIntakePayload(alap());
    assert.equal("registryMismatchNote" in payload.data.company, false);
  });

  it("jogi személy tagnál megmondjuk, hogy ő nem tényleges tulajdonos", () => {
    // A szerver hiány-vizsgálata a cégjegyzéki tag TÍPUSÁT nem nézi (Karmester mérte a saját
    // kódjukon, 2026-12-05), ezért a 100%-os kft. tagra "kimaradt tulajdonos" jelzés keletkezik.
    // Az a jelzés azt javasolná, hogy a kft-t vegyék fel tényleges tulajdonosnak - a Pmt. 3. § 38.
    // ezt kizárja. Ez a mondat jelenik meg az ő felületükön, és ez előzheti meg a téves felvételt.
    const { payload } = buildIntakePayload(
      alap({
        members: [{ name: "Anya Holding Kft.", ownershipPercentage: 100, isManagingDirector: false, isLegalEntity: true }],
        beneficialOwners: [{ name: "Mögöttes Mária", effectiveShare: 100, indirect: true, natural: szemely(), pep: NEM }],
      }),
    );
    const megjegyzes = payload.data.company.registryMismatchNote;
    // Mindkét eltérés-sorukra válaszol: a közvetett arányra és a jogi személy tagra.
    assert.match(megjegyzes, /közvetett tulajdonos/);
    assert.match(megjegyzes, /jogi személy tag/);
    assert.match(megjegyzes, /Pmt\. 3\. § 38\./);
    // A szerver 500 karakternél vág; a két mondat együtt sem érheti el.
    assert.ok(megjegyzes.length <= 500, `${megjegyzes.length} karakter`);
  });

  it("jogi személy tag közvetett tulajdonos nélkül is kap magyarázatot", () => {
    const { payload } = buildIntakePayload(
      alap({
        members: [{ name: "Anya Holding Kft.", ownershipPercentage: 100, isManagingDirector: false, isLegalEntity: true }],
      }),
    );
    const megjegyzes = payload.data.company.registryMismatchNote;
    assert.match(megjegyzes, /jogi személy tag/);
    assert.equal(/közvetett tulajdonos/.test(megjegyzes), false);
  });
});

describe("a lánc végén álló tulajdonos adata eljut a bekérésbe", () => {
  const lancSzemely = {
    birthName: "Mögöttes Mária",
    nationality: "nemet",
    birthPlace: "Berlin",
    birthDate: "1975-04-11",
    motherName: "Teszt Anna",
    address: "10115 Berlin, Minta utca 3.",
  };

  const lancos = (natural) =>
    beadvany({
      owners: [
        {
          type: "legal",
          ownershipPercent: 100,
          legal: {
            companyName: "Anya Holding Kft.",
            owners: [{ type: "natural", ownershipPercent: 60, name: "Mögöttes Mária", natural, pep: NEM }],
          },
        },
      ],
      representative: szemelyAdat("Ügyvezető Ödön"),
    });

  it("a lánc csomópontjában megadott adat átmegy, és nincs több hiány", () => {
    const { input, problems } = intakeInputFromContract(lancos(lancSzemely));
    assert.deepEqual(problems, []);

    const { payload, problems: torzsProblemak } = buildIntakePayload(input);
    const tt = payload.data.beneficialOwners[0];
    assert.equal(tt.name, "Mögöttes Mária");
    assert.equal(tt.birthDate, "1975-04-11");
    assert.equal(tt.birthPlace, "Berlin");
    assert.equal(tt.residence, "10115 Berlin, Minta utca 3.");
    assert.equal(tt.nationality, "Német");
    assert.equal(tt.interestType, "INDIRECT_OWNERSHIP");
    assert.equal(tt.ownershipPercentage, 100);
    assert.equal(tt.isPep, false);
    // Enélkül a beküldés INTAKE_INCOMPLETE-et adott volna, és a bekérés piszkozat maradt volna.
    assert.deepEqual(torzsProblemak, []);
  });

  it("adat nélkül továbbra is pontosan megmondja, mi hiányzik", () => {
    const { input } = intakeInputFromContract(lancos(undefined));
    const { problems } = buildIntakePayload(input);
    const uzenetek = problems.map((p) => p.message).join(" | ");
    assert.match(uzenetek, /állampolgársága/);
    assert.match(uzenetek, /születési helye/);
    assert.match(uzenetek, /születési ideje/);
    assert.match(uzenetek, /lakcíme/);
  });

  it("a közvetlen tag adatát NEM a láncból veszi", () => {
    const { input } = intakeInputFromContract(beadvany());
    assert.equal(input.beneficialOwners[0].natural.birthDate, "1980-02-03");
    assert.equal(input.beneficialOwners[0].indirect, false);
  });
});

describe("egy szám áll az iraton és a bekérésben", () => {
  // A fogadó nyilvántartás (DECIMAL(7,4)) a negyedik tizedes alatti részt csendben elkerekíti.
  // Ha mi ennél pontosabb számot adnánk át, az átvilágítási adatlapon és a PEP-nyilatkozaton
  // más arány állna, mint az ő nyilvántartásában. Ezért a láncon számolt arány már nálunk is
  // négy tizedes - és amit átadunk, azon már nincs mit kerekíteniük.
  const lancos = () =>
    beadvany({
      owners: [
        {
          type: "legal",
          ownershipPercent: 70.33,
          legal: {
            companyName: "Köztes Kft.",
            owners: [
              {
                type: "natural",
                ownershipPercent: 45.57,
                name: "Mögöttes Mária",
                natural: {
                  nationality: "magyar",
                  birthPlace: "Tesztváros",
                  birthDate: "1975-04-11",
                  address: "1234 Tesztváros, Példa utca 3.",
                },
                pep: NEM,
              },
            ],
          },
        },
      ],
      representative: szemelyAdat("Ügyvezető Ödön"),
    });

  it("a hat tizedesű szorzat négy tizedessel megy át, ugyanazzal a számmal, amit az irat kiír", () => {
    const { input, problems } = intakeInputFromContract(lancos());
    assert.deepEqual(problems, []);
    // Az iratok ezt a számot írják ki (TULAJDONOS_ARANY = String(effectiveShare)).
    assert.equal(input.beneficialOwners[0].effectiveShare, 32.0494);

    const { payload, problems: torzsProblemak } = buildIntakePayload(input);
    assert.deepEqual(torzsProblemak, []);
    // És pontosan ez megy át - nem 32,049381, amiből náluk 32,0494 lenne.
    assert.equal(payload.data.beneficialOwners[0].ownershipPercentage, 32.0494);
    assert.equal(String(payload.data.beneficialOwners[0].ownershipPercentage).split(".")[1].length, 4);
  });

  it("a tagok aránya is a nyilvántartható négy tizedesen megy át", () => {
    const { input } = intakeInputFromContract(
      beadvany({
        owners: [
          { type: "natural", ownershipPercent: 66.666666, natural: szemelyAdat("Kovács János"), pep: NEM },
          { type: "natural", ownershipPercent: 33.333334, natural: szemelyAdat("Szabó Éva"), pep: NEM },
        ],
      }),
    );
    assert.deepEqual(
      input.members.map((m) => m.ownershipPercentage),
      [66.6667, 33.3333],
    );
  });
});
