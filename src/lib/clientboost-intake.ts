/**
 * A ClientBoost agent-API adatbekérésének (intake) leképezése.
 *
 * Forrás: a ClientBoost mezőszintű szerződése (2026-11-27, a master b22813210 kódjából kiolvasva),
 * kiegészítve 2026-11-28-án a `members[]` / `beneficialOwners[]` elhatárolással.
 *
 * Ez a modul SZÁNDÉKOSAN tiszta: nem hív hálózatot és nem olvas állapotot, csak alakít. Így a
 * leképezés - ahol a hibák jogi következménnyel járnak - maradéktalanul tesztelhető. A hálózati
 * rész a `clientboost-api.ts`-ben van.
 *
 * ⛔ A két tömb NEM ugyanaz, és ez a leggyakoribb hiba:
 * - `company.members[]`: a cég MINDEN tagja, a jogi személy tag is, a saját nevén.
 * - `beneficialOwners[]`: CSAK természetes személyek, a láncon át feloldva. Jogi személy tag ide
 *   nem kerül - a mögötte álló ember kerül, `INDIRECT_OWNERSHIP` jogcímmel.
 */

import { NATIONALITIES } from "./contract-types.ts";
import {
  OFFICE_ADDRESS,
  beneficialOwnersOf,
  chainNodeAt,
  companyFullName,
  pepDeclarationOf,
  roundShare,
  type BeneficialOwner,
  type ChainOwner,
  type PepDeclarant,
  type PepDeclarationInput,
} from "./docx-data.ts";

/** A ClientBoost tényleges tulajdonosi jogcímei. */
export type IntakeInterestType =
  | "DIRECT_OWNERSHIP"
  | "INDIRECT_OWNERSHIP"
  | "VOTING_RIGHT"
  | "OTHER_CONTROL"
  | "DECISIVE_INFLUENCE"
  | "SENIOR_OFFICER";

/** Egy tényleges tulajdonos, ahogy a hívó összeállítja (a lánc már feloldva). */
export type IntakeBeneficialOwner = {
  name: string;
  /** A láncon átszámolt, effektív arány. `null`, ha nem állapítható meg. */
  effectiveShare: number | null;
  /** Igaz, ha a láncon keresztül jutottunk el hozzá. */
  indirect: boolean;
  /** A SZEMÉLYES adatai, ha megvannak. A lánc végén álló embernél ma csak a neve van. */
  natural?: { birthName?: string; nationality?: string; birthPlace?: string; birthDate?: string; address?: string };
  /** A PEP-válasza. Hiányában a beküldés elhasal (INTAKE_INCOMPLETE) - ez Pmt.-kötelezettség. */
  pep?: { isPep?: boolean; isPepRelative?: boolean; isPepAssociate?: boolean; pepDetails?: string };
  /** Felülírja a jogcímet: 25% alatti meghatározó befolyás vagy vezető tisztségviselő esetén. */
  interestTypeOverride?: IntakeInterestType;
};

export type IntakeInput = {
  /** A cég teljes neve, a cégformával együtt (buildDocxData CEG_TELJES_NEV). */
  companyFullName: string;
  company: { isNew?: boolean; taxNumber?: string; mainActivity?: string };
  /** A székhely, amit nyújtunk - egy sorban, pl. "1064 Budapest, Izabella utca 68/b.". */
  seat: string;
  contact: { fullName?: string; email?: string; phone?: string };
  /** MINDEN tag, a jogi személy is. */
  /** `isLegalEntity` csak a megjegyzéshez kell, a beküldött törzsbe nem megy bele. */
  members: { name: string; ownershipPercentage?: number | null; isManagingDirector: boolean; isLegalEntity?: boolean }[];
  beneficialOwners: IntakeBeneficialOwner[];
  representative: { fullName?: string; idType?: string; idNumber?: string };
  locale?: string;
};

/**
 * Amit egy wizard-beadványból az átadás használ. Szándékosan NEM a teljes `ContractData`:
 * így látszik, hogy az átadás mit olvas, és a teszt is e nélkül a szerkezet nélkül megírható.
 */
export type IntakeContract = {
  company?: { isNew?: boolean; name?: string; legalForm?: string; taxNumber?: string; mainActivity?: string };
  contact?: { fullName?: string; email?: string; phone?: string };
  owners?: {
    type?: string;
    ownershipPercent?: unknown;
    pep?: PepDeclarationInput;
    natural?: {
      fullName?: string;
      birthName?: string;
      nationality?: string;
      birthPlace?: string;
      birthDate?: string;
      address?: string;
    };
    legal?: { companyName?: string; listed?: boolean; owners?: ChainOwner[] };
  }[];
  representative?: {
    fullName?: string;
    birthName?: string;
    nationality?: string;
    birthPlace?: string;
    birthDate?: string;
    address?: string;
    idType?: string;
    idNumber?: string;
  };
  representativePep?: PepDeclarationInput;
  pepDeclaration?: PepDeclarationInput;
  decisiveInfluence?: { exists?: boolean; details?: string };
};

/** A hossz-korlátok a szerződésből. A szerver 400-at ad, de az üzenet nem tükrözi vissza az értéket. */
const KORLAT = {
  name: 255,
  taxNumber: 32,
  mainActivity: 255,
  email: 254,
  phone: 40,
  residence: 500,
  zip: 10,
  city: 100,
  line1: 200,
  pepDetails: 2000,
  documentNumber: 100,
  /** A ClientBoost darabszám-korlátai. A két tömb NEM ugyanaz, és a korlátjuk sem. */
  members: 30,
  beneficialOwners: 10,
} as const;

/**
 * Azok a jogcímek, amelyeknél az arány KÖTELEZŐ, és 0 < p <= 100 kell legyen.
 *
 * A másik háromnál (`OTHER_CONTROL`, `DECISIVE_INFLUENCE`, `SENIOR_OFFICER`) nincs arány - ez
 * szándékos: a vezető tisztségviselő nem egy százalék alapján tényleges tulajdonos.
 */
const ARANY_KOTELEZO: readonly IntakeInterestType[] = ["DIRECT_OWNERSHIP", "INDIRECT_OWNERSHIP", "VOTING_RIGHT"];

/**
 * Egy magyar cím szétszedése irányítószámra, településre és a maradékra.
 *
 * ⚠ A harmadik mező neve `line1`, NEM `line`. A ClientBoost Agent API ugyanazt a mezőt két néven
 * ismeri, irányonként (Karmester mérte a saját kódjukon, 2026-12-09):
 *   - KIOLVASÁS (`GET /agent-api/customers`): `seat.line`
 *   - BEKÜLDÉS (`POST /agent-api/intake`): `seat.line1`
 * Mi csak beküldünk, tehát nálunk mindig `line1` a helyes. A beküldés `forbidNonWhitelisted`
 * módban validál, ezért a `line` nem "elnézett többlet", hanem AZONNALI 400 - az egész átadás
 * elbukik tőle. A `zip` és a `city` neve mindkét irányban ugyanaz.
 *
 * Ők aliasznak felveszik majd a `line`-t is, de a kanonikus név a `line1` marad, tehát ez a
 * megoldás a javításuk után is helyes.
 */
export function splitAddress(cim: string): { zip?: string; city?: string; line1?: string } {
  const t = (cim || "").trim();
  if (!t) return {};
  const m = t.match(/^(\d{4})\s+([^,]+?)\s*,\s*(.+)$/);
  if (!m) return { line1: t.slice(0, KORLAT.line1) };
  return { zip: m[1], city: m[2].trim().slice(0, KORLAT.city), line1: m[3].trim().slice(0, KORLAT.line1) };
}

/** A wizard okmánytípusa a ClientBoost enumjára. Ismeretlennél OTHER, mert a hiány is adat. */
export function documentTypeOf(idType?: string): "ID_CARD" | "PASSPORT" | "DRIVING_LICENCE" | "RESIDENCE_PERMIT" | "OTHER" {
  switch (idType) {
    case "personal_id":
      return "ID_CARD";
    case "passport":
      return "PASSPORT";
    case "drivers_license":
      return "DRIVING_LICENCE";
    default:
      return "OTHER";
  }
}

/**
 * A jogcím. A felülírás erősebb: a 25% alatti meghatározó befolyás és a vezető tisztségviselő
 * nem a láncból következik.
 *
 * ⚠ A `SENIOR_OFFICER` a VÉGSŐ tartalék. Ha a lánc feloldható, az `INDIRECT_OWNERSHIP` a helyes -
 * a `SENIOR_OFFICER` ott rögzített HAMIS adat lenne a ClientBoost oldalán.
 */
export function interestTypeOf(b: IntakeBeneficialOwner): IntakeInterestType {
  if (b.interestTypeOverride) return b.interestTypeOverride;
  return b.indirect ? "INDIRECT_OWNERSHIP" : "DIRECT_OWNERSHIP";
}

/** Igaz, ha a három PEP-kérdésre van kifejezett válasz. A hiány NEM "nem PEP". */
export function pepAnswered(pep?: IntakeBeneficialOwner["pep"]): boolean {
  return typeof pep?.isPep === "boolean" && typeof pep?.isPepRelative === "boolean" && typeof pep?.isPepAssociate === "boolean";
}

/**
 * Az állampolgárság a wizardban KÓD ("magyar", "nemet"), a ClientBoost viszont szabad szöveget vár.
 * A kódot kiírjuk, különben a másik rendszerbe "nemet" kerülne. Ismeretlen kód úgy megy, ahogy van.
 */
export function nationalityText(ertek: string | undefined): string | undefined {
  const t = (ertek || "").trim();
  if (!t) return undefined;
  return NATIONALITIES.find((n) => n.value === t)?.label.hu ?? t;
}

const vag = (ertek: string | undefined, max: number): string | undefined => {
  const t = (ertek || "").trim();
  return t ? t.slice(0, max) : undefined;
};

/** A beküldéshez hiányzó dolgok, emberi szóval. A létrehozás ezektől még lefut. */
export type IntakeProblem = { field: string; message: string };

/**
 * A `POST /agent-api/intake` törzse, és ami a BEKÜLDÉSHEZ még hiányzik.
 *
 * A létrehozáskor minden mező opcionális - a teljességet a beküldés ellenőrzi (INTAKE_INCOMPLETE).
 * Ezért a hiányokat nem elhallgatjuk és nem pótoljuk kitalált értékkel, hanem visszaadjuk.
 */
export function buildIntakePayload(input: IntakeInput): {
  payload: Record<string, unknown>;
  problems: IntakeProblem[];
} {
  const problems: IntakeProblem[] = [];

  const beneficialOwners = input.beneficialOwners.map((b, i) => {
    const hely = `${i + 1}. tényleges tulajdonos (${b.name || "névtelen"})`;
    if (!b.name.trim()) problems.push({ field: hely, message: "nincs megadva a neve" });
    if (!pepAnswered(b.pep)) {
      problems.push({ field: hely, message: "nincs kifejezett PEP-válasza - a beküldés enélkül elhasal (INTAKE_INCOMPLETE)" });
    }
    if (!b.natural?.nationality) problems.push({ field: hely, message: "nincs állampolgársága" });
    if (!b.natural?.birthPlace) problems.push({ field: hely, message: "nincs születési helye" });
    if (!b.natural?.birthDate) problems.push({ field: hely, message: "nincs születési ideje" });
    if (!b.natural?.address) problems.push({ field: hely, message: "nincs lakcíme" });

    // Az arány a tulajdoni és szavazati jogcímeknél kötelező, és 0 < p <= 100. A vezető
    // tisztségviselőnél és a meghatározó befolyásnál NINCS arány - ott a hiánya a helyes.
    const jogcim = interestTypeOf(b);
    if (ARANY_KOTELEZO.includes(jogcim)) {
      if (b.effectiveShare === null) {
        problems.push({ field: hely, message: `a(z) ${jogcim} jogcímhez arány kell, de nem állapítható meg` });
      } else if (!(b.effectiveShare > 0 && b.effectiveShare <= 100)) {
        problems.push({ field: hely, message: `az aránya (${b.effectiveShare}%) nem esik a 0-100 tartományba` });
      }
    }

    const erintett = Boolean(b.pep?.isPep || b.pep?.isPepRelative || b.pep?.isPepAssociate);
    return dropUres({
      name: vag(b.name, KORLAT.name),
      birthName: vag(b.natural?.birthName, KORLAT.name),
      nationality: vag(nationalityText(b.natural?.nationality), KORLAT.name),
      birthPlace: vag(b.natural?.birthPlace, KORLAT.name),
      birthDate: vag(b.natural?.birthDate, 32),
      residence: vag(b.natural?.address, KORLAT.residence),
      interestType: jogcim,
      ownershipPercentage: b.effectiveShare === null ? undefined : b.effectiveShare,
      // Csak kifejezett válasz megy át. A hiányzó mezőt a szerver sem fordítja "nem PEP"-re.
      isPep: pepAnswered(b.pep) ? erintett : undefined,
      pepDetails: vag(b.pep?.pepDetails, KORLAT.pepDetails),
    });
  });

  if (beneficialOwners.length === 0) {
    problems.push({ field: "beneficialOwners", message: "egyetlen tényleges tulajdonost sem azonosítottunk" });
  }
  if (beneficialOwners.length > KORLAT.beneficialOwners) {
    problems.push({
      field: "beneficialOwners",
      message: `${beneficialOwners.length} tényleges tulajdonos van, a ClientBoost legfeljebb ${KORLAT.beneficialOwners}-et fogad`,
    });
  }

  /**
   * Miért térnek el az arányaink a cégjegyzéktől.
   *
   * A ClientBoost a bejelentett tényleges tulajdonosokat a cégjegyzéki tagokhoz méri, és NEM nézi a
   * jogcímet (Karmester, 2026-12-04, a szerver `computeDiscrepancies` kódjából). Ezért a közvetett
   * tulajdonosra ott eltérés-jelzés keletkezik - ez várt kimenet, nem hiba. Ha pedig a közvetett
   * tulajdonos neve egybeesik egy közvetlen tagéval, a szerver a mi EFFEKTÍV arányunkat a tag
   * KÖZVETLEN arányához hasonlítja. Ez a megjegyzés mondja meg az okát; a felület így "megmagyarázott"
   * eltérésként mutatja, nem elintézetlen ellentmondásként.
   *
   * A jogi személy tagról külön is szólunk. A szerver `BENEFICIAL_OWNER_MISSING` vizsgálata a
   * cégjegyzéki tag típusát NEM nézi (Karmester mérte a saját kódjukon, 2026-12-05: a 100%-os kft.
   * tagra rásül, és a válaszban KÉT eltérés-sor keletkezik). Az a sor azt javasolja az ügyintézőnek,
   * hogy vegye fel tényleges tulajdonosként a kft-t - amit a Pmt. 3. § 38. kizár. A javításuk náluk
   * van napirenden; addig ez a mondat az egyetlen, ami az ő felületükön megjelenik és megelőzheti,
   * hogy valaki jogi személyt írjon be tényleges tulajdonosnak.
   */
  const vanKozvetett = beneficialOwners.some((b) => b.interestType === "INDIRECT_OWNERSHIP");
  const vanJogiTag = input.members.some((m) => m.isLegalEntity);
  const registryMismatchNote =
    vanKozvetett || vanJogiTag
      ? vag(
          [
            vanKozvetett &&
              "A bejelentett tényleges tulajdonosok között közvetett tulajdonos is van. Az ő arányuk a " +
                "tulajdonosi láncon átszámolt, effektív arány (Ptk. 8:2. § (4)), ezért eltér a cégjegyzékbe " +
                "bejegyzett közvetlen tagok arányától, és a nevük nem is szerepel a cégjegyzékben.",
            vanJogiTag &&
              "A cégjegyzékbe bejegyzett jogi személy tag a Pmt. 3. § 38. szerint NEM tényleges tulajdonos, " +
                "ezért a tényleges tulajdonosok közé nem vehető fel - a rá vonatkozó hiányjelzés téves.",
          ]
            .filter(Boolean)
            .join(" "),
          500,
        )
      : undefined;

  // Az eljáró személy: ha ő maga is tényleges tulajdonos, a két helyet az indexe köti össze.
  const kepviseloNev = (input.representative.fullName || "").trim();
  const sajatIndex = beneficialOwners.findIndex((b) => (b.name as string) === kepviseloNev);

  const payload: Record<string, unknown> = {
    data: dropUres({
      company: dropUres({
        kind: input.company.isNew ? "FORMING" : "EXISTING",
        name: vag(input.companyFullName, KORLAT.name),
        taxNumber: vag(input.company.taxNumber, KORLAT.taxNumber),
        mainActivity: vag(input.company.mainActivity, KORLAT.mainActivity),
        registryMismatchNote,
        seat: ures(splitAddress(input.seat)) ? undefined : splitAddress(input.seat),
        members: input.members.map((m) =>
          dropUres({
            name: vag(m.name, KORLAT.name),
            ownershipPercentage: m.ownershipPercentage ?? undefined,
            isManagingDirector: m.isManagingDirector,
          }),
        ),
      }),
      contact: dropUres({
        name: vag(input.contact.fullName, KORLAT.name),
        email: vag(input.contact.email, KORLAT.email),
        phone: vag(input.contact.phone, KORLAT.phone),
      }),
      beneficialOwners,
      actingPerson: dropUres({
        beneficialOwnerIndex: sajatIndex >= 0 ? sajatIndex : undefined,
        name: vag(kepviseloNev, KORLAT.name),
        title: "LEGAL_REPRESENTATIVE",
        documentType: documentTypeOf(input.representative.idType),
        documentNumber: vag(input.representative.idNumber, KORLAT.documentNumber),
      }),
    }),
  };
  if (input.locale) payload.locale = input.locale.slice(0, 5);

  if (!kepviseloNev) problems.push({ field: "actingPerson", message: "nincs megadva az eljáró személy neve" });
  if (!(input.representative.idNumber || "").trim()) {
    problems.push({ field: "actingPerson", message: "nincs megadva az eljáró személy okmányszáma - a beküldés enélkül elhasal" });
  }
  if (input.members.length === 0) problems.push({ field: "company.members", message: "egyetlen tagot sem adtunk meg" });
  if (input.members.length > KORLAT.members) {
    problems.push({ field: "company.members", message: `${input.members.length} tag van, a ClientBoost legfeljebb ${KORLAT.members}-at fogad` });
  }

  return { payload, problems };
}

/** `undefined` értékű kulcsok nélkül: a szerver a hiányt és az üres sztringet nem egyformán kezeli. */
function dropUres<T extends Record<string, unknown>>(o: T): T {
  const ki: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) ki[k] = v;
  return ki as T;
}

const ures = (o: Record<string, unknown>) => Object.keys(dropUres(o)).length === 0;

/* ------------------------------------------------------------------------------------------------
 * A beadványból az intake bemenete
 * ---------------------------------------------------------------------------------------------- */

/**
 * Egy wizard-beadványból összeállítja az intake bemenetét.
 *
 * Ez is tiszta függvény: se hálózat, se Firestore. Így a legkényesebb döntés - KI megy át
 * tényleges tulajdonosként - tesztelhető, és egyetlen helyen dől el.
 *
 * ⚠ A jogcím-választás nem kényelmi kérdés. Három eset van, és a harmadikban szándékosan NEM
 * adunk át senkit:
 *
 * 1. Van azonosított tényleges tulajdonos → mindegyik átmegy, `DIRECT_OWNERSHIP` vagy
 *    `INDIRECT_OWNERSHIP` jogcímmel (a láncon átszámolt aránnyal).
 * 2. Nincs 25%-os természetes személy, ÉS nincs nyitott ág → a Pmt. 3. § 38. f) szerint a vezető
 *    tisztségviselő a tényleges tulajdonos, `SENIOR_OFFICER` jogcímmel.
 * 3. Van NYITOTT ÁG (jegyzett anyacég, hiányzó lánc, a követett mélység vége) → a tényleges
 *    tulajdonos nem hiányzik, hanem ISMERETLEN. A 38. f) csak valódi hiányra szól, ezért a
 *    vezető tisztségviselő NEM léphet a helyére: ilyenkor üres a tömb, és a hiány megjegyzésként
 *    látszik. A `SENIOR_OFFICER` itt rögzített HAMIS adat lenne a ClientBoost oldalán.
 */
export function intakeInputFromContract(contract: IntakeContract): {
  input: IntakeInput;
  problems: IntakeProblem[];
} {
  const problems: IntakeProblem[] = [];
  const owners = contract.owners || [];
  const { beneficialOwners: tenylegesek, unresolved } = beneficialOwnersOf(owners);

  const kepviselo = contract.representative;
  const egyezik = (a?: string, b?: string) => normalNev(a) !== "" && normalNev(a) === normalNev(b);

  // MINDEN tag, a jogi személy is, a saját nevén. Az ügyvezetői jelölés abból derül ki, hogy a
  // tag neve megegyezik a képviselő nevével - az űrlap külön nem kérdezi, ezért csak a biztos
  // egyezésre mondjuk igaznak.
  const members = owners.map((o) => ({
    name: (o.type === "legal" ? o.legal?.companyName : o.natural?.fullName) || "",
    // Négy tizedes: ennél többet a fogadó nyilvántartás csendben elkerekítene.
    ownershipPercentage: aranyOrNull(o.ownershipPercent),
    isManagingDirector: o.type !== "legal" && egyezik(o.natural?.fullName, kepviselo?.fullName),
    isLegalEntity: o.type === "legal",
  }));
  members.forEach((m, i) => {
    if (!m.name.trim()) problems.push({ field: `${i + 1}. tag`, message: "nincs megadva a neve" });
  });

  const beneficialOwners: IntakeBeneficialOwner[] = tenylegesek.map((b) => {
    // Közvetlen tagnál a saját kártyája, a láncon állónál a lánc-csomópontja hordozza az adatot.
    // A kettő MÁS helyen van, de ugyanaz a mezőkészlet - a láncon az okmány hiányzik belőle.
    const kozvetlenAdat = b.indirect
      ? chainNodeAt({ owners }, b.ownerNumber, b.indexPath)?.natural
      : owners[b.ownerNumber - 1]?.natural;
    const pep = pepDeclarationOf(contract, declarantOf(b));
    return {
      name: b.name,
      effectiveShare: b.effectiveShare,
      indirect: b.indirect,
      natural: kozvetlenAdat
        ? {
            birthName: kozvetlenAdat.birthName,
            nationality: kozvetlenAdat.nationality,
            birthPlace: kozvetlenAdat.birthPlace,
            birthDate: kozvetlenAdat.birthDate,
            address: kozvetlenAdat.address,
          }
        : undefined,
      pep,
    };
  });

  if (tenylegesek.length === 0) {
    if (unresolved.length > 0) {
      // 3. eset: nem adunk át senkit. Ez nem elnézés, hanem a Pmt. 3. § 38. f) korlátja.
      problems.push({
        field: "beneficialOwners",
        message:
          `${unresolved.length} ágon nem derült ki, ki a tényleges tulajdonos (${unresolved.map((u) => u.path).join("; ")}). ` +
          "A vezető tisztségviselő nem léphet a helyére (Pmt. 3. § 38. f) csak valódi hiányra szól), " +
          "ezért egyetlen tényleges tulajdonos sem megy át - ezt az átvilágításnál kell tisztázni.",
      });
    } else if (kepviselo) {
      // 2. eset: a vezető tisztségviselő a tényleges tulajdonos.
      beneficialOwners.push({
        name: kepviselo.fullName || "",
        effectiveShare: null,
        indirect: false,
        interestTypeOverride: "SENIOR_OFFICER",
        natural: {
          birthName: kepviselo.birthName,
          nationality: kepviselo.nationality,
          birthPlace: kepviselo.birthPlace,
          birthDate: kepviselo.birthDate,
          address: kepviselo.address,
        },
        pep: pepDeclarationOf(contract, { kind: "representative", reason: "nincs-25-szazalekos" }),
      });
    }
  }

  // A 25% ALATTI meghatározó befolyás (Pmt. 3. § 38. b)): az ügyfél kijelentette, de a személy
  // adatait az űrlap ma nem kéri be, ezért gépből nem tudjuk átadni.
  if (contract.decisiveInfluence?.exists) {
    problems.push({
      field: "decisiveInfluence",
      message:
        "Az ügyfél 25% alatti meghatározó befolyást jelentett" +
        (contract.decisiveInfluence.details ? ` ("${contract.decisiveInfluence.details}")` : "") +
        ". Ez a személy is tényleges tulajdonos (Pmt. 3. § 38. b)), de az adatait az űrlap nem kéri be, " +
        "ezért őt a ClientBoostban kézzel kell felvenni.",
    });
  }

  const input: IntakeInput = {
    companyFullName: companyFullName(contract.company),
    company: {
      isNew: contract.company?.isNew,
      taxNumber: contract.company?.taxNumber,
      mainActivity: contract.company?.mainActivity,
    },
    seat: OFFICE_ADDRESS,
    contact: {
      fullName: contract.contact?.fullName,
      email: contract.contact?.email,
      phone: contract.contact?.phone,
    },
    members,
    beneficialOwners,
    representative: {
      fullName: kepviselo?.fullName,
      idType: kepviselo?.idType,
      idNumber: kepviselo?.idNumber,
    },
    locale: "hu",
  };

  return { input, problems };
}

/** A tényleges tulajdonos PEP-nyilatkozatának a helye: közvetlen tag, vagy a lánc egy eleme. */
function declarantOf(b: BeneficialOwner): PepDeclarant {
  return b.indirect
    ? { kind: "chain", ownerNumber: b.ownerNumber, indexPath: b.indexPath, name: b.name }
    : { kind: "owner", ownerNumber: b.ownerNumber };
}

/** Névösszehasonlításhoz: a sortörés, a dupla szóköz és a kis-nagybetű nem jelent más embert. */
const normalNev = (n?: string) => (n || "").trim().replace(/\s+/g, " ").toLowerCase();

/** A wizard a százalékot sztringként is tárolhatja. Értelmezhetetlen értékből `null` lesz, nem 0. */
/** A tulajdoni hányad a nyilvántartható négy tizedesre kerekítve (ld. `SHARE_DECIMALS`). */
function aranyOrNull(ertek: unknown): number | null {
  const n = szamOrNull(ertek);
  return n === null ? null : roundShare(n);
}

function szamOrNull(ertek: unknown): number | null {
  if (typeof ertek === "number") return Number.isFinite(ertek) ? ertek : null;
  const t = String(ertek ?? "").trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
