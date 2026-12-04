/**
 * Az átadás MEGTERVEZÉSE: mi megy át, milyen azonosítóval, és mi nem megy.
 *
 * Tiszta modul: se hálózat, se állapot. A hálózati lépések a `clientboost-api.ts`-ben vannak, az
 * adat-leképezés a `clientboost-intake.ts`-ben. Ez a kettő között áll: a fájlok hozzárendelése, az
 * idempotencia-kulcs és az a két korlát, amit a szerver nem tud ellenőrizni helyettünk.
 */

import type { IntakeFileSlot } from "./clientboost-api.ts";
import type { IntakeProblem } from "./clientboost-intake.ts";

/** Egy átadandó fájl. A tartalomtípust és a hosszt a letöltés állapítja meg, nem mi találjuk ki. */
export type HandoverFile = {
  slot: IntakeFileSlot;
  /** Emberi megnevezés, ez a ClientBoost `label` mezője. */
  label: string;
  /** A Firebase Storage letöltési URL-je. */
  url: string;
  fileName: string;
};

/** A ClientBoost fájl-korlátai (mezőszintű szerződés, 2026-11-27). */
export const HANDOVER_FILE_LIMITS = { maxFiles: 12, maxBytesPerFile: 20 * 1024 * 1024, maxBytesTotal: 60 * 1024 * 1024 } as const;

/** A ClientBoost a tényleges bájtokat ellenőrzi, nem a megadott típust. Amit elfogad: */
export const HANDOVER_ACCEPTED_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;

/**
 * Ahonnan a szerver fájlt letölthet. SZŰK lista szándékosan: a fájl-URL-eket a böngészőből kapja a
 * végpont, és egy szabadon megadható URL-lel a szervert idegen - akár belső - címek letöltésére
 * lehetne használni (SSRF). Ezért nem elég https-t kérni.
 */
export const HANDOVER_ALLOWED_FILE_HOSTS = [
  "firebasestorage.googleapis.com",
  "emarketplace-8aab1.firebasestorage.app",
  "storage.googleapis.com",
] as const;

/** Igaz, ha az URL a saját tárhelyünkre mutat. Minden más URL-t vissza kell utasítani. */
export function allowedFileUrl(url: string): boolean {
  let cim: URL;
  try {
    cim = new URL(url);
  } catch {
    return false;
  }
  if (cim.protocol !== "https:") return false;
  return (HANDOVER_ALLOWED_FILE_HOSTS as readonly string[]).includes(cim.hostname);
}

type UploadedDocuments = {
  idFront?: string;
  idBack?: string;
  passport?: string;
  addressCard?: string;
  companyExtract?: string;
  otherDocuments?: string[];
};

/** A fájlnév a Storage-útvonal utolsó eleméből, ha megvan; különben a hely nevéből. */
function fileNameOf(url: string, path: string | undefined, fallback: string): string {
  const alap = (path || "").split("/").filter(Boolean).pop();
  if (alap) return decodeURIComponent(alap).slice(0, 255);
  // A letöltési URL-ben az objektum útvonala kódolva van: `/o/<url-kódolt útvonal>`.
  const m = url.match(/\/o\/([^?]+)/);
  if (m) {
    const nev = decodeURIComponent(m[1]).split("/").filter(Boolean).pop();
    if (nev) return nev.slice(0, 255);
  }
  return fallback;
}

/**
 * Melyik feltöltött fájl melyik ClientBoost-helyre megy.
 *
 * Az útlevél azért kerülhet az `ID_FRONT` helyre, mert az a "személyazonosító okmány első oldala",
 * és az útlevélnek egyetlen adatlapja van. Ha a személyi is megvan, akkor viszont az övé az
 * `ID_FRONT`, az útlevél pedig `OTHER` megnevezéssel - így egyik sem szorítja ki a másikat.
 */
export function handoverFilePlan(
  docs: UploadedDocuments | undefined,
  paths: Record<string, string | undefined> | undefined,
): { files: HandoverFile[]; problems: IntakeProblem[] } {
  const d = docs || {};
  const p = paths || {};
  const files: HandoverFile[] = [];
  const problems: IntakeProblem[] = [];

  const hozzaad = (url: string | undefined, slot: IntakeFileSlot, label: string, kulcs?: string, fallback = "fajl") => {
    if (!url) return;
    if (!allowedFileUrl(url)) {
      problems.push({ field: label, message: "a fájl hivatkozása nem a saját tárhelyünkre mutat, ezért nem adjuk át" });
      return;
    }
    files.push({ slot, label, url, fileName: fileNameOf(url, kulcs ? p[kulcs] : undefined, fallback) });
  };

  const vanSzemelyi = Boolean(d.idFront);
  hozzaad(d.idFront, "ID_FRONT", "személyi igazolvány, előlap", "idFront", "szemelyi-elo");
  hozzaad(d.idBack, "ID_BACK", "személyi igazolvány, hátlap", "idBack", "szemelyi-hat");
  hozzaad(d.passport, vanSzemelyi ? "OTHER" : "ID_FRONT", "útlevél", "passport", "utlevel");
  hozzaad(d.addressCard, "ADDRESS_CARD", "lakcímkártya", "addressCard", "lakcimkartya");
  hozzaad(d.companyExtract, "OTHER", "cégkivonat", "companyExtract", "cegkivonat");
  (d.otherDocuments || []).forEach((url, i) => hozzaad(url, "OTHER", `egyéb dokumentum ${i + 1}`, undefined, `egyeb-${i + 1}`));

  if (files.length === 0) {
    problems.push({ field: "fájlok", message: "egyetlen okmánymásolat sincs feltöltve - a bekérés fájl nélkül megy át" });
  }
  if (files.length > HANDOVER_FILE_LIMITS.maxFiles) {
    problems.push({
      field: "fájlok",
      message: `${files.length} fájl van, a ClientBoost bekérésenként legfeljebb ${HANDOVER_FILE_LIMITS.maxFiles}-t fogad`,
    });
  }

  return { files, problems };
}

/**
 * Az elfogadás bizonyítéka a beküldéshez: az ügyfél SAJÁT elfogadása, a verzióval együtt.
 *
 * ⛔ Itt nem találunk ki időbélyeget. A ClientBoost a 30 napnál régebbi elfogadást 400-zal utasítja
 * el, és a kézenfekvő "akkor írjuk a mai dátumot" egy olyan elfogadást rögzítene, ami nem történt
 * meg. Ha az ügyfél elfogadása régi, az a bekérés ott, kézzel zárható le - ezt kiírjuk.
 */
export function handoverAcceptance(
  consent: { acceptedAt?: Date | string; termsVersion?: string } | undefined,
  most: Date = new Date(),
): { acceptance?: { acceptedAt: string; acceptedTextVersion: string }; problems: IntakeProblem[] } {
  const problems: IntakeProblem[] = [];
  const nyers = consent?.acceptedAt;
  const ido = nyers instanceof Date ? nyers : nyers ? new Date(nyers) : undefined;
  const verzio = (consent?.termsVersion || "").trim();

  if (!ido || Number.isNaN(ido.getTime())) {
    problems.push({ field: "elfogadás", message: "a beadványon nincs elfogadási időpont, ezért a bekérés nem küldhető be" });
  }
  if (!verzio) {
    problems.push({ field: "elfogadás", message: "a beadványon nincs ÁSZF-verzió, ezért a bekérés nem küldhető be" });
  } else if (!/^[A-Za-z0-9._:-]{1,50}$/.test(verzio)) {
    problems.push({ field: "elfogadás", message: `a ClientBoost nem fogadja el ezt a verzió-jelölést: "${verzio}"` });
  }
  if (!ido || Number.isNaN(ido.getTime()) || problems.length > 0) return { problems };

  const napok = Math.floor((most.getTime() - ido.getTime()) / 86_400_000);
  if (napok > 30) {
    problems.push({
      field: "elfogadás",
      message: `az ügyfél elfogadása ${napok} napos, a ClientBoost 30 napnál régebbit nem fogad el - a bekérés létrejön, de ott kézzel kell lezárni`,
    });
  }
  return { acceptance: { acceptedAt: ido.toISOString(), acceptedTextVersion: verzio }, problems };
}

/**
 * Kulcsrendben kiírt JSON. Azért kell, mert az idempotencia-kulcs ebből számol: ha a kulcsok
 * sorrendje változna, ugyanaz az adat más kulcsot adna, és egy második kattintás MÁSODIK bekérést
 * hozna létre ugyanarról az ügyfélről.
 */
export function stableStringify(ertek: unknown): string {
  if (ertek === null || typeof ertek !== "object") return JSON.stringify(ertek) ?? "null";
  if (Array.isArray(ertek)) return `[${ertek.map(stableStringify).join(",")}]`;
  const kulcsok = Object.keys(ertek as Record<string, unknown>).sort();
  return `{${kulcsok.map((k) => `${JSON.stringify(k)}:${stableStringify((ertek as Record<string, unknown>)[k])}`).join(",")}}`;
}

/** Rövid, stabil lenyomat. Nem titkosítási célra: csak azt dönti el, ugyanaz-e az adat. */
export function payloadFingerprint(payload: unknown): string {
  const szoveg = stableStringify(payload);
  // FNV-1a, 32 bit. Kétszer, eltérő kezdőértékkel, hogy a véletlen egyezés esélye kicsi legyen.
  const fnv = (kezdo: number) => {
    let h = kezdo;
    for (let i = 0; i < szoveg.length; i += 1) {
      h ^= szoveg.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(36).padStart(7, "0");
  };
  return `${fnv(0x811c9dc5)}${fnv(0x7fffffff)}`;
}

/**
 * Az `Idempotency-Key`. Tartalmazza a beadvány azonosítóját ÉS az adat lenyomatát:
 *
 * - ugyanaz az adat, második kattintás → ugyanaz a kulcs → a ClientBoost 200-at ad az EREDETI
 *   azonosítóval, és nem ír semmit. Nincs kettőzés.
 * - JAVÍTOTT adat → más kulcs → új bekérés. Ez szándékos: azonos kulcs más törzzsel 422-t adna
 *   (`AGENT_API_IDEMPOTENCY_MISMATCH`), és akkor a javítás soha nem jutna át. A korábbi, piszkozat
 *   állapotú bekérés ilyenkor ott marad - ezért írjuk vissza a beadványra, mi indult el.
 */
export function idempotencyKeyFor(contractId: string, payload: unknown): string {
  const azonosito = (contractId || "").trim().replace(/[^A-Za-z0-9._:-]/g, "") || "nincs-azonosito";
  return `em-${azonosito}-${payloadFingerprint(payload)}`.slice(0, 128);
}

/* ------------------------------------------------------------------------------------------------
 * IDEIGLENES: a fogadó oldal kerekítése
 * ---------------------------------------------------------------------------------------------- */

/**
 * ⚠ A ClientBoost a JÓVÁHAGYÁSKOR egészre kerekíti a részesedést.
 *
 * Mérve a ClientBoost oldalán, 2026-12-04-én (`customer-intake-approval.service.ts`, `Math.round`,
 * és az `owner.entity.ts` `int` oszlopa). A bekérés maga a tört arányt hibátlanul elfogadja és
 * visszaadja - a veszteség ott keletkezik, ahol a bekérésből ügyfél lesz. Tehát 27,5% a másik
 * rendszer ügyfél-rekordjában 28% lesz.
 *
 * Miért számít nekünk külön: nálunk a tört arány NEM ritkaság, hanem a fő eset. A Ptk. 8:2. § (4)
 * szerinti effektív arány a láncon átszámolt érték, és ez rendszeresen tört szám.
 *
 * ⛔ Ezt NEM mi javítjuk, és NEM kerekítünk előre: a mi oldalunkon a pontos arány a helyes adat, és
 * egy előre kerekített érték ugyanazt a hibát rögzítené, csak nálunk is. Amit tehetünk: szólunk az
 * ügyintézőnek, hogy a jóváhagyás után helyesbíteni kell.
 *
 * A ClientBoost javítása (DECIMAL migráció + a kerekítés kivétele) 2026-12-18-ra ígért.
 * ⚙ AMIKOR A JAVÍTÁS ÉLESBEN VAN, ezt a kapcsolót kell hamisra állítani - a dátum magától nem
 * kapcsolja ki, mert ha a javítás csúszik, a néma elhallgatás rosszabb lenne, mint a felesleges szó.
 */
export const CLIENTBOOST_ROUNDS_SHARES = true;

/** A tört arányú tulajdonosok, akiknél a jóváhagyás után helyesbíteni kell. */
export function shareRoundingWarnings(
  beneficialOwners: { name: string; effectiveShare: number | null }[],
): IntakeProblem[] {
  if (!CLIENTBOOST_ROUNDS_SHARES) return [];
  return beneficialOwners
    .filter((b) => b.effectiveShare !== null && !Number.isInteger(b.effectiveShare))
    .map((b) => ({
      field: b.name || "tényleges tulajdonos",
      message:
        `az aránya ${String(b.effectiveShare).replace(".", ",")}%, a smartszékhely viszont a jóváhagyáskor ` +
        `egészre kerekít (${Math.round(b.effectiveShare as number)}%). A bekérésben a pontos érték marad; ` +
        "a jóváhagyás után ott kézzel kell helyesbíteni. (A javításuk 2026-12-18-ra ígért.)",
    }));
}
