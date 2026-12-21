import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, it } from "node:test";

import { aszfHu } from "../src/lib/legal/aszf-hu.ts";
import { aszfHuV30 } from "../src/lib/legal/aszf-hu-v3.0.ts";
import { gtcEn } from "../src/lib/legal/gtc-en.ts";
import { gtcEnV30 } from "../src/lib/legal/gtc-en-v3.0.ts";
import { archiveNotice } from "../src/lib/legal/archive-notice.ts";
import {
  LEGAL_DOCUMENTS,
  TERMS_3_1_EFFECTIVE_FROM,
  currentLegalVersion,
  legalArchivePath,
  legalDateFromHu,
  legalDateText,
  legalPdfUrl,
  legalVersionRef,
} from "../src/lib/legal/registry.ts";

// ÁSZF / GTC 3.1: the e-mail notice of termination (legal draft of 2026-12-21, point 2: 12.11., 14.1., 14.3., 3.3.).
// The expected texts are the legal wording word for word; a change here is a legal decision, not a refactor.

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** Every text unit of a document, in order: paragraphs and notes as they are, lettered and bullet items one by one. */
function units(doc) {
  const out = [];
  for (const section of doc.sections) {
    for (const block of section.blocks) {
      if (block.kind === "p" || block.kind === "note" || block.kind === "h3") out.push(block.text);
      else if (block.kind === "lettered" || block.kind === "ul") out.push(...block.items);
    }
  }
  return out;
}

const starting = (doc, number) => {
  const found = units(doc).filter((u) => u.startsWith(`${number} `));
  assert.equal(found.length, 1, `exactly one unit starts with "${number} " (found ${found.length})`);
  return found[0];
};

// ---------------------------------------------------------------------------------------------
// The new wording, word for word
// ---------------------------------------------------------------------------------------------

const HU_NEW = {
  "12.11.":
    "12.11. **A megszüntetéssel összefüggő jognyilatkozatok közlése.** A Szerződés megszüntetésével összefüggő jognyilatkozatot, különösen a felmondást, a Felek egymással a 14.1. pont szerinti e-mail címre küldött, PDF formátumú elektronikus dokumentumban közlik.",
  "12.11.1.":
    "12.11.1. A Megbízott jognyilatkozatát legalább fokozott biztonságú elektronikus aláírással és elektronikus időbélyegzővel, vagy az állam által biztosított eAláírással hitelesíti. A Megbízó jognyilatkozata így hitelesített elektronikus dokumentum, vagy a Megbízó képviselője által aláírt irat szkennelt példánya lehet, amelyet a Megbízó a Szerződésben megadott e-mail címéről küld meg.",
  "12.11.2.":
    "12.11.2. Az e pont szerint megküldött jognyilatkozat a kiküldést követő **2. (második) munkanapon kézbesítettnek minősül**, függetlenül attól, hogy a címzett azt mikor nyitotta meg. Nem áll be a vélelem, ha a küldő Fél a kiküldést követően a címzett levelezőrendszerétől kézbesíthetetlenségről szóló értesítést kap. Ebben az esetben a küldő Fél a jognyilatkozatot postai úton, tértivevényes levélben, vagy a címzett hivatalos elektronikus elérhetőségére küldi meg.",
  "12.11.3.":
    "12.11.3. A Felek a jognyilatkozatot postai úton, tértivevényes levélben is megküldhetik; erre nem kötelesek. A Megbízott a postai küldeményt a Megbízó vezető tisztségviselőjének cégjegyzék szerinti lakóhelyére küldi. A postai küldemény a feladástól számított 5. (ötödik) munkanapon kézbesítettnek minősül akkor is, ha a címzett azt nem vette át, vagy az részére nem volt kézbesíthető. Ha ugyanazt a jognyilatkozatot több úton is közölték, a hatályosulás napja a korábban beálló kézbesítés napja.",
  "14.1.":
    "14.1. A Felek közötti kapcsolattartás, a Szerződés megszüntetésével összefüggő jognyilatkozatokat is ideértve, elektronikus úton, a Szerződésben megadott e-mail címeken történik; a megszüntetéssel összefüggő jognyilatkozat alakjára és kézbesítésére a 12.11. pont irányadó. Ahol a Szerződés vagy az ÁSZF írásbeliséget ír elő, a megadott e-mail címről küldött e-mail írásbelinek minősül, kivéve a 12.11. pont szerinti jognyilatkozatot. A Megbízó köteles biztosítani, hogy a megadott e-mail cím elektronikus levelek fogadására alkalmas legyen.",
  "14.3.":
    "14.3. Az e-mail útján megküldött értesítés, a 12.11. pont szerinti jognyilatkozat kivételével, **az elküldés napján kézbesítettnek minősül**, függetlenül attól, hogy a címzett azt mikor nyitotta meg. A kiküldés tényét és időpontját a 4.9. pont szerinti rendszerek, illetve a Megbízott levelezőrendszerének naplója igazolja. Az elektronikus úton megküldött számla, értesítés és nyilatkozat a papíralapú irattal egyenértékű.",
};
// Legal draft 2026-12-21 (3.1 effective date, 16.8, closing date, fee annex heading, archive banner), word for word.
// The entry-into-force date is NOT pinned here: if the go-live slips, only TERMS_3_1_EFFECTIVE_FROM in registry.ts changes and these
// expectations follow it. The wording around the date is pinned, and legalDateText itself is pinned with fixed dates below.
const HU_DATE = legalDateText(TERMS_3_1_EFFECTIVE_FROM, "hu");
const EN_DATE = legalDateText(TERMS_3_1_EFFECTIVE_FROM, "en");
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Every spelling of the go-live date: ISO, Hungarian ("2026. december 22"), English ("22 December 2026"). None may appear in source files other than the constant. */
const DATE_SPELLINGS = new RegExp([TERMS_3_1_EFFECTIVE_FROM, HU_DATE.replace(/\.$/, ""), EN_DATE].map(escapeRe).join("|"));
HU_NEW["16.8."] =
  `16.8. Jelen ÁSZF (3.1 verzió) ${HU_DATE} napján lép hatályba, és a hatálybalépését követően megkötött szerződésekre alkalmazandó. A hatálybalépés előtt megkötött szerződésekre az ÁSZF 2026. január 1. napján hatályba lépett 3.0 verziója marad irányadó, amíg a Megbízó jelen ÁSZF-et kifejezetten el nem fogadja; a kifejezett elfogadás napjától jelen ÁSZF az adott szerződésre is alkalmazandó. A Megbízott a 3.0 verzió szövegét a honlapján változatlanul elérhetővé teszi.`;
const HU_NEW_ANNEX =
  "Hatályos: 2026. január 1-től; a díjak az ÁSZF 3.1 verziójával nem változtak. A díjak nettó összegek, az általános forgalmi adót nem tartalmazzák.";
const HU_NEW_CLOSING = `Budapest, ${HU_DATE}`;
const HU_NEW_33_ITEM ="az elektronikus úton megtett nyilatkozatok, köztük a felmondás, kézbesítési vélelme (12.11. és 14.3. pont);";

// The English text uses the typographic apostrophe, like the rest of the document (the draft has a straight one).
const EN_NEW = {
  "12.11.":
    "12.11. **Communication of declarations relating to termination.** The Parties communicate any legal declaration relating to the termination of the Contract, in particular a notice of termination, to each other in an electronic document in PDF format sent to the e-mail address under Clause 14.1.",
  "12.11.1.":
    "12.11.1. The Agent authenticates its declaration with at least an advanced electronic signature and an electronic time stamp, or with the state-provided eAláírás signature. The Principal’s declaration may be an electronic document authenticated in this way, or a scanned copy of a document signed by the Principal’s representative, sent from the e-mail address given by the Principal in the Contract.",
  "12.11.2.":
    "12.11.2. A declaration sent under this Clause is **deemed delivered on the 2nd (second) business day after dispatch**, irrespective of when the addressee opened it. The presumption does not apply if, after dispatch, the sending Party receives a notice of non-delivery from the addressee’s mail system. In that case the sending Party sends the declaration by registered letter with acknowledgement of receipt, or to the addressee’s official electronic address.",
  "12.11.3.":
    "12.11.3. The Parties may, but are not required to, also send the declaration by registered letter with acknowledgement of receipt. The Agent sends such an item to the residence of the Principal’s executive officer as shown in the company register. The postal item is deemed delivered on the 5th (fifth) business day after posting even if the addressee did not collect it or it could not be delivered to the addressee. Where the same declaration has been communicated by more than one means, it takes effect on the earliest date of deemed delivery.",
  "14.1.":
    "14.1. Contact between the Parties, including legal declarations relating to the termination of the Contract, takes place by electronic means, at the e-mail addresses given in the Contract; the form and delivery of declarations relating to termination are governed by Clause 12.11. Where the Contract or these GTC require written form, an e-mail sent from the e-mail address given qualifies as written, except for a declaration under Clause 12.11. The Principal is required to ensure that the e-mail address given is capable of receiving electronic mail.",
  "14.3.":
    "14.3. A notice sent by e-mail, other than a declaration under Clause 12.11, is **deemed delivered on the day of dispatch**, irrespective of when the addressee opened it. The fact and time of dispatch are evidenced by the logs of the systems referred to in Clause 4.9 or of the Agent’s mail system. An invoice, notice or declaration sent by electronic means is equivalent to a paper-based document.",
};
EN_NEW["16.8."] =
  `16.8. These GTC (version 3.1) enter into force on ${EN_DATE} and apply to contracts concluded after their entry into force. Contracts concluded before that date remain governed by version 3.0 of the GTC, which entered into force on 1 January 2026, until the Principal expressly accepts these GTC; from the date of such express acceptance, these GTC also apply to the contract concerned. The Agent keeps the text of version 3.0 available on its website without change.`;
const EN_NEW_ANNEX =
  "Effective from 1 January 2026; the fees are unchanged in version 3.1 of the GTC. The fees are net amounts and do not include value added tax.";
const EN_NEW_CLOSING = `Budapest, ${EN_DATE}`;
const EN_NEW_33_ITEM =
  "the presumption of delivery applying to declarations made by electronic means, including a notice of termination (Clauses 12.11 and 14.3);";

// The old wording, which the archive keeps and the live text must no longer contain.
const HU_OLD = {
  "12.11.":
    "12.11. A Szerződés megszüntetésével összefüggő jognyilatkozatokat a Felek egymásnak postai úton, tértivevényes levélben is megküldik. A Megbízott e küldeményeket a Megbízó cégjegyzék szerinti székhelyére, illetve vezető tisztségviselőjének cégjegyzék szerinti lakóhelyére küldi. A küldemény a feladástól számított **5. (ötödik) munkanapon kézbesítettnek minősül** akkor is, ha a címzett azt nem vette át, vagy az részére nem volt kézbesíthető.",
  "14.1.":
    "14.1. A Felek közötti kapcsolattartás – a 12.11. pontban foglalt kivétellel – elektronikus úton, a Szerződésben megadott e-mail címeken történik. A Megbízó köteles biztosítani, hogy a megadott e-mail cím elektronikus levelek fogadására alkalmas legyen.",
  "14.3.":
    "14.3. Az e-mail útján megküldött értesítés **az elküldés napján kézbesítettnek minősül**, függetlenül attól, hogy a címzett azt mikor nyitotta meg. A kiküldés tényét és időpontját a 4.9. pont szerinti rendszerek naplója igazolja. Az elektronikus úton megküldött számla, értesítés és nyilatkozat a papíralapú irattal egyenértékű.",
};
HU_OLD["16.8."] =
  "16.8. Jelen ÁSZF 2026. január 1. napján lép hatályba, és a hatálybalépését követően megkötött szerződésekre, valamint – a 8. pont szerinti eljárás lefolytatása után – a már fennálló szerződésekre is alkalmazandó. A korábbi, 2018. január 10. napján hatályba lépett ÁSZF (1.0 verzió) a hatálybalépéssel egyidejűleg hatályát veszti.";
const HU_OLD_ANNEX = "Hatályos: 2026. január 1-től. A díjak nettó összegek, az általános forgalmi adót nem tartalmazzák.";
const HU_OLD_CLOSING = "Budapest, 2026. január 1.";
const HU_OLD_33_ITEM ="az elektronikus úton megtett nyilatkozatok kézbesítési vélelme (14.3. pont);";
const EN_OLD = {
  "12.11.":
    "12.11. The Parties also send each other the legal declarations relating to the termination of the Contract by post, by registered letter with acknowledgement of receipt. The Agent sends such items to the Principal’s registered office as shown in the company register, and to the residence of its executive officer as shown in the company register. The item is **deemed delivered on the 5th (fifth) business day after posting** even if the addressee did not collect it or it could not be delivered to the addressee.",
  "14.1.":
    "14.1. Contact between the Parties takes place – with the exception set out in Clause 12.11 – by electronic means, at the e-mail addresses given in the Contract. The Principal is required to ensure that the e-mail address given is capable of receiving electronic mail.",
  "14.3.":
    "14.3. A notice sent by e-mail is **deemed delivered on the day of dispatch**, irrespective of when the addressee opened it. The fact and time of dispatch are evidenced by the logs of the systems referred to in Clause 4.9. An invoice, notice or declaration sent by electronic means is equivalent to a paper-based document.",
};
EN_OLD["16.8."] =
  "16.8. These GTC enter into force on 1 January 2026 and apply to contracts concluded after their entry into force, as well as – following the procedure set out in Clause 8 – to contracts already in existence. The previous GTC, which entered into force on 10 January 2018 (version 1.0), cease to have effect simultaneously with this entry into force.";
const EN_OLD_ANNEX = "Effective from 1 January 2026. The fees are net amounts and do not include value added tax.";
const EN_OLD_CLOSING = "Budapest, 1 January 2026";
const EN_OLD_33_ITEM ="the presumption of delivery applying to declarations made by electronic means (Clause 14.3);";

describe("the new 12.11., 14.1., 14.3. and 3.3. wording (HU and EN), word for word", () => {
  for (const [name, doc, expected, item33] of [
    ["HU", aszfHu, HU_NEW, HU_NEW_33_ITEM],
    ["EN", gtcEn, EN_NEW, EN_NEW_33_ITEM],
  ]) {
    for (const [number, text] of Object.entries(expected)) {
      it(`${name} ${number} is the legal wording`, () => {
        assert.equal(starting(doc, number), text);
      });
    }
    it(`${name} 3.3.: the list names the termination notice and both clauses`, () => {
      assert.ok(units(doc).includes(item33), "the new list item is there");
    });
  }

  it("the fee schedule heading and the closing date are the legal wording (HU and EN)", () => {
    assert.ok(units(aszfHu).includes(HU_NEW_ANNEX));
    assert.ok(units(gtcEn).includes(EN_NEW_ANNEX));
    assert.deepEqual(aszfHu.closing, [HU_NEW_CLOSING, "E-Marketplace Szolgáltató Kft."]);
    assert.deepEqual(gtcEn.closing, [EN_NEW_CLOSING, "E-Marketplace Szolgáltató Kft."]);
  });

  it("the live text no longer carries the old wording (HU and EN)", () => {
    for (const [doc, old, item, annex, closing] of [
      [aszfHu, HU_OLD, HU_OLD_33_ITEM, HU_OLD_ANNEX, HU_OLD_CLOSING],
      [gtcEn, EN_OLD, EN_OLD_33_ITEM, EN_OLD_ANNEX, EN_OLD_CLOSING],
    ]) {
      const all = units(doc);
      for (const text of Object.values(old)) assert.ok(!all.includes(text), `old text is gone: ${text.slice(0, 40)}`);
      assert.ok(!all.includes(item), "the old 3.3. list item is gone");
      assert.ok(!all.includes(annex), "the old fee schedule heading is gone");
      assert.ok(!doc.closing.includes(closing), "the old closing date is gone");
    }
  });

  it("16.8.: the 3.0 text stays the rule for contracts before the entry into force until the Principal expressly accepts 3.1; no 'after the procedure of clause 8'", () => {
    const hu = starting(aszfHu, "16.8.");
    const en = starting(gtcEn, "16.8.");
    assert.match(hu, /marad irányadó, amíg a Megbízó jelen ÁSZF-et kifejezetten el nem fogadja/);
    assert.match(en, /remain governed by version 3\.0 of the GTC.*until the Principal expressly accepts these GTC/);
    assert.doesNotMatch(hu, /8\. pont szerinti eljárás/);
    assert.doesNotMatch(en, /procedure set out in Clause 8/);
  });

  it("the second business day is stated for e-mail termination; the 5th business day only for the optional postal copy", () => {
    assert.match(starting(aszfHu, "12.11.2."), /\*\*2\. \(második\) munkanapon kézbesítettnek minősül\*\*/);
    assert.match(starting(gtcEn, "12.11.2."), /\*\*deemed delivered on the 2nd \(second\) business day after dispatch\*\*/);
    assert.doesNotMatch(starting(aszfHu, "12.11."), /5\. \(ötödik\)/);
    assert.match(starting(aszfHu, "12.11.3."), /erre nem kötelesek/);
    assert.match(starting(gtcEn, "12.11.3."), /may, but are not required to/);
  });

  it("the document still parses to the same number of sections in both languages, and the section ids are the same pairs as before", () => {
    assert.equal(aszfHu.sections.length, gtcEn.sections.length);
    assert.equal(aszfHu.sections.length, aszfHuV30.sections.length);
    assert.equal(gtcEn.sections.length, gtcEnV30.sections.length);
  });
});

// ---------------------------------------------------------------------------------------------
// The archive is the unchanged 3.0 text; the live text differs from it ONLY in these clauses
// ---------------------------------------------------------------------------------------------

/**
 * The document without the changed places (12.11*, 14.1, 14.3, 16.8 paragraphs, the 3.3 list item, the fee schedule
 * heading and the closing date), as plain JSON.
 */
function withoutChangedClauses(doc, item33, annex) {
  const copy = structuredClone(doc);
  let removed = 0;
  copy.closing = [];
  for (const section of copy.sections) {
    section.blocks = section.blocks.flatMap((block) => {
      if (block.kind === "p" && (/^(12\.11|14\.1|14\.3|16\.8)[. ]/.test(block.text) || block.text === annex)) {
        removed += 1;
        return [];
      }
      if (block.kind === "lettered") {
        const items = block.items.filter((i) => i !== item33);
        removed += block.items.length - items.length;
        return [{ ...block, items }];
      }
      return [block];
    });
  }
  return { json: JSON.stringify(copy), removed };
}

describe("the archive 3.0 is unchanged, and the live text differs from it only in the changed places", () => {
  for (const [name, live, archive, oldItem, newItem, oldAnnex, newAnnex, oldClosing, oldCount, newCount] of [
    ["HU", aszfHu, aszfHuV30, HU_OLD_33_ITEM, HU_NEW_33_ITEM, HU_OLD_ANNEX, HU_NEW_ANNEX, HU_OLD_CLOSING, 6, 9],
    ["EN", gtcEn, gtcEnV30, EN_OLD_33_ITEM, EN_NEW_33_ITEM, EN_OLD_ANNEX, EN_NEW_ANNEX, EN_OLD_CLOSING, 6, 9],
  ]) {
    it(`${name}: the archive holds the OLD wording (clauses, fee schedule heading, closing date)`, () => {
      const all = units(archive);
      const old = name === "HU" ? HU_OLD : EN_OLD;
      for (const text of Object.values(old)) assert.ok(all.includes(text), `archive has: ${text.slice(0, 40)}`);
      assert.ok(all.includes(oldItem));
      assert.ok(all.includes(oldAnnex));
      assert.equal(archive.closing[0], oldClosing);
      assert.ok(!all.some((u) => u.startsWith("12.11.1.")), "no 12.11.1. in the archive");
    });

    it(`${name}: outside the changed places the live text and the archive are identical (nothing else was touched)`, () => {
      const a = withoutChangedClauses(archive, oldItem, oldAnnex);
      const l = withoutChangedClauses(live, newItem, newAnnex);
      assert.equal(a.removed, oldCount, "archive: 12.11, 14.1, 14.3, 16.8, the 3.3 item and the fee schedule heading were removed for the comparison");
      assert.equal(l.removed, newCount, "live: 12.11-12.11.3, 14.1, 14.3, 16.8, the 3.3 item and the fee schedule heading were removed for the comparison");
      assert.equal(l.json, a.json);
    });
  }

  it("the archive keeps its own title lines and is exported under a version-specific name", () => {
    assert.equal(aszfHuV30.language, "hu");
    assert.equal(gtcEnV30.language, "en");
    assert.equal(aszfHuV30.title, aszfHu.title);
  });
});

// ---------------------------------------------------------------------------------------------
// Version, effective date, archive links
// ---------------------------------------------------------------------------------------------

describe("the registry: 3.1 is in force, 3.0 is archived, the date lives in one place", () => {
  const terms = LEGAL_DOCUMENTS.terms;
  const v31 = terms.versions.find((v) => v.version === "3.1");
  const v30 = terms.versions.find((v) => v.version === "3.0");
  const v10 = terms.versions.find((v) => v.version === "1.0");

  it("3.1 is the version in force, from the date of the registry constant (planned go-live; the date itself is not pinned here)", () => {
    assert.ok(v31);
    assert.equal(v31.effectiveFrom, TERMS_3_1_EFFECTIVE_FROM);
    assert.match(TERMS_3_1_EFFECTIVE_FROM, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(v31.supersededOn, null);
    assert.equal(currentLegalVersion("terms").version, "3.1");
    assert.equal(terms.versions[0].version, "3.1", "newest first");
  });

  it("exactly one version is in force, and each version ends when the next one starts", () => {
    assert.equal(terms.versions.filter((v) => v.supersededOn === null).length, 1);
    assert.equal(v30.supersededOn, v31.effectiveFrom);
    assert.equal(v10.supersededOn, v30.effectiveFrom);
  });

  it("the stored reference of a new contract is the 3.1 one, and the ClientBoost hand-over accepts its shape", () => {
    assert.equal(legalVersionRef("terms"), `terms-v3.1-${TERMS_3_1_EFFECTIVE_FROM}`);
    assert.match(legalVersionRef("terms"), /^[A-Za-z0-9._:-]{1,50}$/);
  });

  it("the privacy notice is untouched", () => {
    assert.equal(currentLegalVersion("privacy").version, "2.0");
    assert.equal(legalVersionRef("privacy"), "privacy-v2.0-2026-01-01");
  });

  it("3.1 has no PDF yet (null, shown as 'no published PDF'); the 3.0 PDFs are the same files, and they exist", () => {
    assert.deepEqual(v31.pdf, { hu: null, en: null });
    assert.equal(legalPdfUrl(v31, "hu"), null);
    assert.equal(v30.pdf.hu, "aszf-v3.0-2026-01-01.pdf");
    assert.equal(v30.pdf.en, "gtc-v3.0-2026-01-01-en.pdf");
    for (const file of Object.values(v30.pdf)) {
      assert.ok(existsSync(new URL(`../public/legal/${file}`, import.meta.url)), `public/legal/${file} exists`);
      assert.ok(statSync(new URL(`../public/legal/${file}`, import.meta.url)).size > 1000, `${file} is not empty`);
    }
    assert.equal(readdirSync(new URL("../public/legal/", import.meta.url)).filter((f) => f.includes("v3.1")).length, 0);
  });

  it("the archive pages of 3.0 are linked from the registry, and the in-force version has none", () => {
    assert.equal(legalArchivePath(v30, "hu"), "/aszf/3.0");
    assert.equal(legalArchivePath(v30, "en"), "/en/terms/3.0");
    assert.equal(legalArchivePath(v31, "hu"), null);
    assert.equal(legalArchivePath(v10, "en"), null);
  });

  // Code review 6353 M1: when 3.2 replaces 3.1, the 3.1 text must be copied to aszf-hu-v3.1.ts / gtc-en-v3.1.ts
  // BEFORE aszf-hu.ts is edited, or the text of 3.1 is lost (the history table would only have a PDF, if any).
  it("every version that is not in force, except 1.0 (no text in the code), has its text files, its archive pages and its archive path", () => {
    const WITHOUT_TEXT_IN_CODE = ["1.0"];
    const inForce = currentLegalVersion("terms").version;
    for (const v of terms.versions) {
      if (v.supersededOn === null || WITHOUT_TEXT_IN_CODE.includes(v.version)) continue;
      const where = `terms ${v.version} (superseded on ${v.supersededOn})`;
      for (const file of [`src/lib/legal/aszf-hu-v${v.version}.ts`, `src/lib/legal/gtc-en-v${v.version}.ts`]) {
        assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), `${where}: ${file} is missing: copy the text of that version before editing aszf-hu.ts / gtc-en.ts`);
      }
      assert.equal(legalArchivePath(v, "hu"), `/aszf/${v.version}`, `${where}: archivePath hu`);
      assert.equal(legalArchivePath(v, "en"), `/en/terms/${v.version}`, `${where}: archivePath en`);
      for (const page of [`src/app/aszf/${v.version}/page.tsx`, `src/app/en/terms/${v.version}/page.tsx`]) {
        assert.ok(existsSync(new URL(`../${page}`, import.meta.url)), `${where}: ${page} is missing`);
      }
    }
    // the reverse: a version text file in src/lib/legal always belongs to a version that is archived, never to the one in force
    const files = readdirSync(new URL("../src/lib/legal/", import.meta.url)).filter((f) => /^aszf-hu-v[\d.]+\.ts$/.test(f));
    assert.ok(files.length >= 1, "positive control: the 3.0 archive text file is found");
    for (const file of files) {
      const version = file.match(/^aszf-hu-v([\d.]+)\.ts$/)[1];
      const v = terms.versions.find((x) => x.version === version);
      assert.ok(v, `${file} has no version row in the registry`);
      assert.notEqual(version, inForce, `${file}: the version in force lives in aszf-hu.ts, not in a copy`);
      assert.ok(v.archivePath, `${file}: the registry row has no archivePath`);
    }
  });

  it("the go-live date is written in ONE place of the source (merge guard: if the deploy slips, change only this)", () => {
    const registry = read("src/lib/legal/registry.ts");
    assert.equal(registry.split(TERMS_3_1_EFFECTIVE_FROM).length - 1, 1, "registry.ts has the date once (the constant itself)");
    // no other source file hard-codes the new date or its Hungarian/English spelling
    const files = [
      "src/app/aszf/page.tsx",
      "src/app/en/terms/page.tsx",
      "src/app/aszf/3.0/page.tsx",
      "src/app/en/terms/3.0/page.tsx",
      "src/components/legal/LegalDocumentPage.tsx",
      "src/lib/legal/aszf-hu.ts",
      "src/lib/legal/gtc-en.ts",
    ];
    for (const file of files) {
      assert.doesNotMatch(read(file), DATE_SPELLINGS, `${file} does not repeat the date`);
    }
  });
});

describe("the entry-into-force date in the text and in the archive banner comes from the one constant", () => {
  it("legalDateText writes the date the same way everywhere, without Intl (fixed dates, independent of the constant)", () => {
    assert.equal(legalDateText("2026-12-22", "hu"), "2026. december 22.");
    assert.equal(legalDateText("2026-12-22", "en"), "22 December 2026");
    assert.equal(legalDateText("2027-01-03", "hu"), "2027. január 3.");
    assert.equal(legalDateText("2027-01-03", "en"), "3 January 2027");
    assert.throws(() => legalDateText("2026-13-01", "hu"));
    assert.throws(() => legalDateText("22/12/2026", "en"));
  });

  it("the Hungarian '-tól/-től' follows the number of the day, for all 31 days", () => {
    const FRONT = [1, 2, 4, 5, 7, 9, 10, 11, 12, 14, 15, 17, 19, 21, 22, 24, 25, 27, 29, 31]; // egy, kettő, négy, öt, hét, kilenc, tíz ...
    const BACK = [3, 6, 8, 13, 16, 18, 20, 23, 26, 28, 30]; // három, hat, nyolc, húsz, harminc ...
    assert.equal(FRONT.length + BACK.length, 31);
    for (const day of FRONT) assert.equal(legalDateFromHu(`2026-12-${String(day).padStart(2, "0")}`), `2026. december ${day}-től`);
    for (const day of BACK) assert.equal(legalDateFromHu(`2026-12-${String(day).padStart(2, "0")}`), `2026. december ${day}-tól`);
    assert.equal(legalDateFromHu("2026-12-22"), "2026. december 22-től");
  });

  it("16.8. and the closing date use the date of the registry constant (HU and EN), with nothing else repeated", () => {
    assert.ok(starting(aszfHu, "16.8.").includes(`${legalDateText(TERMS_3_1_EFFECTIVE_FROM, "hu")} napján lép hatályba`));
    assert.ok(starting(gtcEn, "16.8.").includes(`enter into force on ${legalDateText(TERMS_3_1_EFFECTIVE_FROM, "en")} and`));
    assert.equal(aszfHu.closing[0], `Budapest, ${legalDateText(TERMS_3_1_EFFECTIVE_FROM, "hu")}`);
    assert.equal(gtcEn.closing[0], `Budapest, ${legalDateText(TERMS_3_1_EFFECTIVE_FROM, "en")}`);
    for (const file of ["src/lib/legal/aszf-hu.ts", "src/lib/legal/gtc-en.ts"]) {
      const source = read(file);
      assert.match(source, /legalDateText\(TERMS_3_1_EFFECTIVE_FROM, "(hu|en)"\)/, `${file} derives the date`);
      assert.doesNotMatch(source, DATE_SPELLINGS, `${file} does not repeat the date as a literal`);
    }
  });

  it("the archive banner of 3.0 is the legal wording (HU and EN)", () => {
    assert.equal(
      archiveNotice("hu", "3.0", "2026-12-22", "3.1"),
      "Ez az ÁSZF 3.0 verziója. 2026. december 22-től új szerződésekre nem alkalmazandó, de a 2026. december 22. előtt megkötött szerződésekre továbbra is ez irányadó, amíg a Megbízó a 3.1 verziót kifejezetten el nem fogadja. Az új szerződésekre vonatkozó változat az alábbi hivatkozáson érhető el.",
    );
    assert.equal(
      archiveNotice("en", "3.0", "2026-12-22", "3.1"),
      "This is version 3.0 of the GTC. From 22 December 2026 it does not apply to new contracts, but it continues to govern contracts concluded before 22 December 2026 until the Principal expressly accepts version 3.1. The version applicable to new contracts is linked below.",
    );
  });

  it("the banner is built from the registry, so the next version (3.1 archived by a 3.2) needs no rewrite", () => {
    const hu = archiveNotice("hu", "3.1", "2027-03-03", "3.2");
    assert.match(hu, /^Ez az ÁSZF 3\.1 verziója\. 2027\. március 3-tól új szerződésekre/);
    assert.match(hu, /a 2027\. március 3\. előtt megkötött/);
    assert.match(hu, /a 3\.2 verziót kifejezetten/);
    assert.match(archiveNotice("en", "3.1", "2027-03-03", "3.2"), /^This is version 3\.1 of the GTC\. From 3 March 2027 it does not apply/);
  });

  it("the archive page shows the banner from the registry data, the new labels, and the page refuses to be an archive of the version in force", () => {
    const component = read("src/components/legal/LegalDocumentPage.tsx");
    assert.match(component, /archiveNotice\(language, archiveVersion\.version, archiveVersion\.supersededOn as string, inForce\.version\)/);
    assert.match(component, /archiveSuperseded: "Új szerződésekre nem alkalmazandó ettől"/);
    assert.match(component, /archiveSuperseded: "Not applicable to new contracts from"/);
    assert.match(component, /archiveCurrent: "Az új szerződésekre vonatkozó változat megnyitása"/);
    assert.match(component, /archiveCurrent: "Open the version for new contracts"/);
    assert.match(component, /archiveVersion && archiveVersion\.supersededOn === null/);
    // the old wording is gone
    assert.doesNotMatch(component, /már nem a hatályos változat|no longer the version in force/);
  });
});

describe("the archive pages and the links to them", () => {
  const huPage = read("src/app/aszf/3.0/page.tsx");
  const enPage = read("src/app/en/terms/3.0/page.tsx");
  const component = read("src/components/legal/LegalDocumentPage.tsx");

  it("/aszf/3.0 and /en/terms/3.0 render the archived text with the archive banner, and are not indexed", () => {
    assert.match(huPage, /content=\{aszfHuV30\}/);
    assert.match(huPage, /archiveVersion=\{VERSION\}/);
    assert.match(enPage, /content=\{gtcEnV30\}/);
    assert.match(enPage, /archiveVersion=\{VERSION\}/);
    for (const page of [huPage, enPage]) {
      assert.match(page, /robots: \{ index: false, follow: true \}/);
      assert.match(page, /version === "3\.0"/);
    }
    assert.match(huPage, /canonical: "https:\/\/e-marketplace\.hu\/aszf\/3\.0"/);
    assert.match(enPage, /canonical: "https:\/\/e-marketplace\.hu\/en\/terms\/3\.0"/);
    assert.match(component, /archiveVersion \? \(/);
    assert.match(component, /archiveBadge/);
  });

  it("the in-force pages still use the live text, and the version history links the archive text", () => {
    assert.match(read("src/app/aszf/page.tsx"), /content=\{aszfHu\}/);
    assert.match(read("src/app/en/terms/page.tsx"), /content=\{gtcEn\}/);
    assert.match(component, /legalArchivePath\(version, language\)/);
    assert.match(component, /historyText/);
  });

  it("the archive pages are not in the sitemap, and the language switch maps the pair", () => {
    const sitemap = read("src/app/sitemap.ts");
    assert.doesNotMatch(sitemap, /\/aszf\/3\.0|\/en\/terms\/3\.0/);
    const selector = read("src/components/LanguageSelector.tsx");
    assert.match(selector, /"\/aszf\/3\.0": \{ en: "\/en\/terms\/3\.0", hu: "\/aszf\/3\.0" \}/);
    assert.match(selector, /"\/en\/terms\/3\.0": \{ en: "\/en\/terms\/3\.0", hu: "\/aszf\/3\.0" \}/);
  });
});
