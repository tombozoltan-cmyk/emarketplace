/**
 * Admin-hozzáférés ellenőrzése SZERVEROLDALON.
 *
 * Miért kell egyáltalán: az admin felület eddig csak a böngészőben ellenőrizte, ki az admin (a
 * Firestore-szabályok mögött ez elég volt, mert minden olvasás és írás közvetlenül a Firestore-ba
 * ment). Az első olyan végpontnál viszont, amely a NEVÜNKBEN ad ügyfél-adatot egy MÁSIK rendszernek,
 * ez nem elég: a böngészőből bárki küldhet kérést. Ezért a végpont kéri a bejelentkezett admin
 * azonosító jegyét (ID token), és itt ellenőrizzük.
 *
 * Hogyan: a Google saját Identity Toolkit végpontján (`accounts:lookup`). A jegyet a Google
 * érvényesíti - lejárt, hamis vagy más projektből származó jegyre hibát ad -, és visszaadja a
 * fiókot. Így nem kell se új függőség, se kézzel írt JWT-ellenőrzés: aláírás-ellenőrzést saját
 * kézzel írni pont az a fajta kód, amit nem szabad saját kézzel írni.
 *
 * ⚠ A lista a kemény névsor + a `NEXT_PUBLIC_ADMIN_EMAILS`. A Firestore `adminUsers` gyűjteményt itt
 * NEM olvassuk (ahhoz Admin SDK kellene), tehát aki CSAK ott van felvéve, ezt a végpontot nem tudja
 * használni. Ez szándékosan a szigorúbb irány: a hiányzó jogosultság elutasítást ad, nem átengedést.
 */

/** A projekt nyilvános web-API-kulcsa. Ugyanaz, ami a kliens-csomagban is benne van - nem titok. */
const FIREBASE_WEB_API_KEY = "AIzaSyCgvD1B5Vy6NnmYas7E-V54HmWEsepUMs4";

const LOOKUP_URL = "https://identitytoolkit.googleapis.com/v1/accounts:lookup";

/** A kemény névsor. A `NEXT_PUBLIC_ADMIN_EMAILS` ehhez ad hozzá, elvenni nem tud belőle. */
export const DEFAULT_ADMIN_EMAILS: readonly string[] = ["emarketplacekft@gmail.com", "tombo.zoltan@gmail.com"];

/** A teljes lista, kisbetűsítve, egyszer szerepelve. */
export function adminEmails(raw: string | undefined = process.env.NEXT_PUBLIC_ADMIN_EMAILS): string[] {
  const extra = (raw ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return Array.from(new Set([...DEFAULT_ADMIN_EMAILS, ...extra]));
}

export function isAdminEmail(email: string | undefined, raw?: string): boolean {
  const e = (email || "").trim().toLowerCase();
  return Boolean(e) && adminEmails(raw).includes(e);
}

/** A jegy nem érvényes, vagy a fiók nem admin. A `message` szándékosan szűkszavú. */
export class AdminAccessError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "AdminAccessError";
    this.status = status;
  }
}

/**
 * Ellenőrzi a jegyet, és visszaadja a hozzá tartozó admin e-mail-címét. Dob, ha bármi nem stimmel.
 *
 * A hibaüzenet nem mondja meg, mi pontosan a baj (lejárt jegy, nem admin fiók): a végpont hívója
 * ebből nem tanulhat semmi hasznosat, az admin pedig a felületen látja, hogy be van-e jelentkezve.
 */
export async function verifyAdminIdToken(
  idToken: string,
  options: { fetchImpl?: typeof fetch; apiKey?: string; adminEmailsRaw?: string } = {},
): Promise<{ email: string }> {
  const jegy = (idToken || "").trim();
  if (!jegy) throw new AdminAccessError(401, "Hiányzik a bejelentkezési jegy.");

  const hivo = options.fetchImpl ?? fetch;
  let valasz: Response;
  try {
    valasz = await hivo(`${LOOKUP_URL}?key=${encodeURIComponent(options.apiKey ?? FIREBASE_WEB_API_KEY)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: jegy }),
    });
  } catch {
    throw new AdminAccessError(503, "A bejelentkezés ellenőrzése most nem érhető el.");
  }

  if (!valasz.ok) throw new AdminAccessError(401, "A bejelentkezési jegy nem érvényes.");

  const torzs = (await valasz.json().catch(() => null)) as { users?: { email?: string; disabled?: boolean }[] } | null;
  const fiok = torzs?.users?.[0];
  if (!fiok || fiok.disabled) throw new AdminAccessError(401, "A bejelentkezési jegy nem érvényes.");
  if (!isAdminEmail(fiok.email, options.adminEmailsRaw)) {
    throw new AdminAccessError(403, "Ehhez a művelethez admin jogosultság kell.");
  }

  return { email: (fiok.email as string).toLowerCase() };
}
