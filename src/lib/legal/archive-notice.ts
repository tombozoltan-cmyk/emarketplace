import { legalDateFromHu, legalDateText } from "./registry.ts";
import type { LegalLanguage } from "./types";

/**
 * Az archív ÁSZF/GTC-oldal sávjának szövege: a jogi szöveg (3.1 vázlat, 4. pont). A dátumok és a verziók
 * a registryből jönnek, így a szöveg a következő verziónál (3.2) is igaz marad, nem kell átírni.
 *
 * @param version   az archív verzió (pl. "3.0")
 * @param supersededOn  az a nap, amelytől az új szerződésekre már nem ez alkalmazandó (ISO)
 * @param newVersion  az új szerződésekre vonatkozó (hatályos) verzió (pl. "3.1")
 */
export function archiveNotice(
  language: LegalLanguage,
  version: string,
  supersededOn: string,
  newVersion: string,
): string {
  const date = legalDateText(supersededOn, language);
  if (language === "hu") {
    return `Ez az ÁSZF ${version} verziója. ${legalDateFromHu(supersededOn)} új szerződésekre nem alkalmazandó, de a ${date} előtt megkötött szerződésekre továbbra is ez irányadó, amíg a Megbízó a ${newVersion} verziót kifejezetten el nem fogadja. Az új szerződésekre vonatkozó változat az alábbi hivatkozáson érhető el.`;
  }
  return `This is version ${version} of the GTC. From ${date} it does not apply to new contracts, but it continues to govern contracts concluded before ${date} until the Principal expressly accepts version ${newVersion}. The version applicable to new contracts is linked below.`;
}
