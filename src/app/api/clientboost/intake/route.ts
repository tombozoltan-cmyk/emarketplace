import { NextResponse, type NextRequest } from "next/server";

import { AdminAccessError, verifyAdminIdToken } from "@/lib/admin-access";
import {
  ClientBoostApiError,
  ClientBoostConfigError,
  clientboostCreateIntake,
  clientboostFinalizeFile,
  clientboostRequestUpload,
  clientboostSubmitIntake,
  clientboostUploadFile,
  type IntakeFileSlot,
} from "@/lib/clientboost-api";
import {
  HANDOVER_ACCEPTED_TYPES,
  HANDOVER_FILE_LIMITS,
  allowedFileUrl,
  idempotencyKeyFor,
} from "@/lib/clientboost-handover";

/**
 * POST /api/clientboost/intake - az ügyfél-átvilágítási adat átadása a ClientBoostnak.
 *
 * Ez az EGYETLEN hely, ahol ügyfél-adat elhagyja a rendszert, ezért három dolog szándékos:
 *
 * 1. **Admin-jegy kell.** A végpont a bejelentkezett admin azonosító jegyét kéri, és a Google-nél
 *    ellenőrzi. Nélküle a böngészőből bárki küldhetne adatot a másik rendszerbe.
 * 2. **A törzset nem naplózzuk.** Se kérés, se válasz: egy hibanapló itt ügyfél-adatot tartalmazna.
 *    A hibákból csak az állapotkód és a ClientBoost hibakódja megy vissza.
 * 3. **A fájl-URL-eket szűk listához mérjük.** Az URL-eket a böngésző adja; ellenőrzés nélkül a
 *    szervert idegen címek letöltésére lehetne használni (SSRF). Lásd `allowedFileUrl`.
 *
 * A sorrend kötött: létrehozás → fájlok (aláírt URL → feltöltés → lezárás) → beküldés. A `finalize`
 * nélküli fájl függőben marad, és a beküldés nem számolja.
 */

/** Egy lépés eredménye, ahogy a felületen megjelenik. A `detail` soha nem tartalmaz ügyfél-adatot. */
type StepResult = { step: string; ok: boolean; detail?: string };

type Keres = {
  idToken?: unknown;
  contractId?: unknown;
  payload?: unknown;
  files?: unknown;
  acceptance?: unknown;
};

type FileKeres = { slot: IntakeFileSlot; label: string; url: string; fileName: string };

const SLOTOK: readonly IntakeFileSlot[] = ["ID_FRONT", "ID_BACK", "ADDRESS_CARD", "CONTRACT_SIGNED", "SIGNATURE_SPECIMEN", "OTHER"];

function olvasFajlok(nyers: unknown): FileKeres[] {
  if (!Array.isArray(nyers)) return [];
  return nyers.flatMap((f): FileKeres[] => {
    if (!f || typeof f !== "object") return [];
    const { slot, label, url, fileName } = f as Record<string, unknown>;
    if (typeof url !== "string" || typeof fileName !== "string") return [];
    if (typeof slot !== "string" || !SLOTOK.includes(slot as IntakeFileSlot)) return [];
    return [{ slot: slot as IntakeFileSlot, label: typeof label === "string" ? label : "", url, fileName }];
  });
}

export async function POST(request: NextRequest) {
  let test: Keres;
  try {
    test = (await request.json()) as Keres;
  } catch {
    return NextResponse.json({ error: "Hibás kérés." }, { status: 400 });
  }

  // 0. Ki vagy?
  try {
    await verifyAdminIdToken(typeof test.idToken === "string" ? test.idToken : "");
  } catch (hiba) {
    if (hiba instanceof AdminAccessError) return NextResponse.json({ error: hiba.message }, { status: hiba.status });
    return NextResponse.json({ error: "A bejelentkezés ellenőrzése nem sikerült." }, { status: 401 });
  }

  const contractId = typeof test.contractId === "string" ? test.contractId.trim() : "";
  const payload = test.payload;
  if (!contractId) return NextResponse.json({ error: "Hiányzik a beadvány azonosítója." }, { status: 400 });
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json({ error: "Hiányzik az átadandó adat." }, { status: 400 });
  }

  const elfogadas =
    test.acceptance && typeof test.acceptance === "object"
      ? (test.acceptance as { acceptedAt?: unknown; acceptedTextVersion?: unknown })
      : null;
  const fajlok = olvasFajlok(test.files);
  if (fajlok.length > HANDOVER_FILE_LIMITS.maxFiles) {
    return NextResponse.json({ error: `Legfeljebb ${HANDOVER_FILE_LIMITS.maxFiles} fájl adható át egy bekéréshez.` }, { status: 400 });
  }

  const lepesek: StepResult[] = [];
  const idempotencyKey = idempotencyKeyFor(contractId, payload);

  // 1. A bekérés létrehozása. Ismételt kattintásnál ugyanez a kulcs az EREDETI azonosítót adja vissza.
  let intakeId: string;
  let created = false;
  try {
    const eredmeny = await clientboostCreateIntake(payload as Record<string, unknown>, idempotencyKey);
    intakeId = eredmeny.id;
    created = eredmeny.created;
    lepesek.push({ step: "letrehozas", ok: true, detail: created ? "új bekérés" : "már létezett, nem jött létre új" });
  } catch (hiba) {
    return NextResponse.json({ error: hibaSzoveg(hiba), idempotencyKey, steps: lepesek }, { status: 502 });
  }

  // 2-3. A fájlok. Egy elbukott fájl nem állítja meg a többit: a bekérés fájl nélkül is beküldhető.
  let osszesByte = 0;
  for (const fajl of fajlok) {
    const nev = `fajl:${fajl.slot}`;
    try {
      if (!allowedFileUrl(fajl.url)) throw new Error("a fájl hivatkozása nem a saját tárhelyünkre mutat");

      const letoltes = await fetch(fajl.url);
      if (!letoltes.ok) throw new Error(`a fájl nem töltődött le (HTTP ${letoltes.status})`);
      const bajtok = new Uint8Array(await letoltes.arrayBuffer());
      const tipus = (letoltes.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();

      if (!(HANDOVER_ACCEPTED_TYPES as readonly string[]).includes(tipus)) {
        throw new Error(`a ClientBoost nem fogadja el ezt a fájltípust: ${tipus || "ismeretlen"}`);
      }
      if (bajtok.byteLength > HANDOVER_FILE_LIMITS.maxBytesPerFile) throw new Error("a fájl nagyobb 20 MB-nál");
      osszesByte += bajtok.byteLength;
      if (osszesByte > HANDOVER_FILE_LIMITS.maxBytesTotal) throw new Error("a fájlok együtt túllépik a 60 MB-os keretet");

      const jegy = await clientboostRequestUpload(intakeId, {
        slot: fajl.slot,
        fileName: fajl.fileName,
        contentType: tipus,
        contentLength: bajtok.byteLength,
        label: fajl.label || undefined,
      });
      await clientboostUploadFile(jegy.uploadUrl, bajtok, tipus);
      // A lezárás nélkül a fájl függőben marad, és a beküldés nem számolja.
      await clientboostFinalizeFile(intakeId, jegy.fileId);
      lepesek.push({ step: nev, ok: true, detail: fajl.label || undefined });
    } catch (hiba) {
      lepesek.push({ step: nev, ok: false, detail: hibaSzoveg(hiba) });
    }
  }

  // 4. Beküldés. Elfogadás nélkül nem küldünk be: az időbélyeget a szerver nem tölti ki, és mi sem
  //    találjuk ki - az az elfogadás bizonyítéka.
  if (typeof elfogadas?.acceptedAt === "string" && typeof elfogadas?.acceptedTextVersion === "string") {
    try {
      await clientboostSubmitIntake(intakeId, {
        acceptedAt: elfogadas.acceptedAt,
        acceptedTextVersion: elfogadas.acceptedTextVersion,
      });
      lepesek.push({ step: "bekuldes", ok: true });
      return NextResponse.json({ intakeId, created, idempotencyKey, state: "SUBMITTED", steps: lepesek });
    } catch (hiba) {
      lepesek.push({ step: "bekuldes", ok: false, detail: hibaSzoveg(hiba) });
      return NextResponse.json({ intakeId, created, idempotencyKey, state: "DRAFT", steps: lepesek });
    }
  }

  lepesek.push({ step: "bekuldes", ok: false, detail: "nincs elfogadási időpont és verzió, ezért a bekérés piszkozat marad" });
  return NextResponse.json({ intakeId, created, idempotencyKey, state: "DRAFT", steps: lepesek });
}

/**
 * Hibából emberi szöveg - ügyfél-adat NÉLKÜL. A ClientBoost hibaüzenete amúgy sem tükrözi vissza a
 * beküldött értéket, és a sajátjainkba sem teszünk bele adatot.
 */
function hibaSzoveg(hiba: unknown): string {
  if (hiba instanceof ClientBoostApiError) return hiba.message;
  if (hiba instanceof ClientBoostConfigError) return hiba.message;
  if (hiba instanceof Error && hiba.message) return hiba.message;
  return "ismeretlen hiba";
}
