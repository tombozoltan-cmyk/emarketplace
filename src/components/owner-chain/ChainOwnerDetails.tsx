"use client";

import { UserCheck } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { NATIONALITIES, type ChainPersonData, type ContractLanguage, type OwnerData } from "@/lib/contract-types";
import { beneficialOwnersOf, chainNodeAt } from "@/lib/docx-data";

/**
 * A tulajdonosi lánc végén álló tényleges tulajdonos adatai.
 *
 * ⚠ A kulcs az, hogy EZ NEM MINDEN LÁNCSZEMNÉL jelenik meg. A köztes szinteken szándékosan csak
 * nevet, arányt és típust kérünk - ez teszi az űrlapot elviselhetővé. Teljes személyes adat csak
 * attól kell, akiből a számítás szerint (Pmt. 25%, Ptk. 8:2. § (4)) tényleges tulajdonos LETT.
 *
 * Miért az ügyféltől kérjük, és nem az irodában pótoljuk: enélkül a Pmt. szerinti azonosítás
 * hiányos, a ClientBoost-bekérés pedig be sem küldhető (hiányzó születési hely, idő,
 * állampolgárság vagy lakcím esetén a beküldés elhasal, és a bekérés piszkozat marad). Minden
 * ilyen beadvány kézi utómunkát hagyna - külföldi tulajdonosnál pedig hetekig tartó egyeztetést.
 */

type Props = {
  owners: OwnerData[];
  onChange: (ownerNumber: number, indexPath: number[], updates: Partial<ChainPersonData>) => void;
  language: ContractLanguage;
};

export function ChainOwnerDetails({ owners, onChange, language }: Props) {
  const t = language === "hu";
  const { beneficialOwners } = beneficialOwnersOf(owners);
  // Csak a láncon át azonosítottak: a közvetlen tagok adatait a saját kártyájuk kéri be.
  const lancVegiek = beneficialOwners.filter((b) => b.indirect);
  if (lancVegiek.length === 0) return null;

  return (
    <Card className="border-2 border-[color:var(--primary)]/30">
      <CardContent className="space-y-6 p-6">
        <div className="flex items-start gap-2">
          <UserCheck className="mt-0.5 h-5 w-5 shrink-0 text-[color:var(--primary)]" />
          <div>
            <h3 className="font-semibold text-[color:var(--foreground)]">
              {t ? "A cégen keresztüli tulajdonos adatai" : "Details of the owner behind the company"}
            </h3>
            <p className="text-sm text-[color:var(--muted-foreground)]">
              {t
                ? "A megadott tulajdonosi lánc alapján az alábbi személy a cég tényleges tulajdonosa. A törvény szerint őt is azonosítanunk kell, ezért az ő adatait is meg kell adni — ugyanúgy, mintha közvetlenül lenne tag."
                : "Based on the ownership chain you entered, the person below is the beneficial owner of the company. The law requires us to identify them as well, so their details are needed too — just as if they were a direct member."}
            </p>
          </div>
        </div>

        {lancVegiek.map((b) => {
          const csomopont = chainNodeAt({ owners }, b.ownerNumber, b.indexPath);
          const adat: ChainPersonData = csomopont?.natural || {};
          const ir = (updates: Partial<ChainPersonData>) => onChange(b.ownerNumber, b.indexPath, updates);
          const azon = `lanc-${b.ownerNumber}-${b.indexPath.join("-")}`;

          return (
            <div key={azon} className="space-y-4 rounded-lg border border-[color:var(--border)] p-4">
              <div>
                <p className="font-medium text-[color:var(--foreground)]">{b.name}</p>
                <p className="text-xs text-[color:var(--muted-foreground)]">
                  {t ? "Ahogy Ön megadta: " : "As you entered it: "}
                  {b.path}
                  {b.effectiveShare !== null && ` · ${String(b.effectiveShare).replace(".", ",")}%`}
                </p>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <Label htmlFor={`${azon}-szulnev`}>{t ? "Születési név" : "Birth name"}</Label>
                  <Input
                    id={`${azon}-szulnev`}
                    value={adat.birthName || ""}
                    onChange={(e) => ir({ birthName: e.target.value })}
                    placeholder={t ? "Ha megegyezik, hagyja üresen" : "Leave empty if the same"}
                  />
                </div>
                <div>
                  <Label htmlFor={`${azon}-allampolgarsag`}>
                    {t ? "Állampolgárság" : "Nationality"} <span className="text-red-600">*</span>
                  </Label>
                  <NativeSelect
                    id={`${azon}-allampolgarsag`}
                    value={adat.nationality || ""}
                    onChange={(e) => ir({ nationality: e.target.value })}
                  >
                    <option value="">{t ? "Válasszon…" : "Select…"}</option>
                    {NATIONALITIES.map((n) => (
                      <option key={n.value} value={n.value}>
                        {n.label[language]}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <div>
                  <Label htmlFor={`${azon}-szulhely`}>
                    {t ? "Születési hely" : "Place of birth"} <span className="text-red-600">*</span>
                  </Label>
                  <Input
                    id={`${azon}-szulhely`}
                    value={adat.birthPlace || ""}
                    onChange={(e) => ir({ birthPlace: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor={`${azon}-szulido`}>
                    {t ? "Születési idő" : "Date of birth"} <span className="text-red-600">*</span>
                  </Label>
                  <Input
                    id={`${azon}-szulido`}
                    type="date"
                    value={adat.birthDate || ""}
                    onChange={(e) => ir({ birthDate: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor={`${azon}-anyja`}>{t ? "Anyja neve" : "Mother's name"}</Label>
                  <Input
                    id={`${azon}-anyja`}
                    value={adat.motherName || ""}
                    onChange={(e) => ir({ motherName: e.target.value })}
                  />
                </div>
                <div className="md:col-span-2">
                  <Label htmlFor={`${azon}-lakcim`}>
                    {t ? "Lakcím" : "Address"} <span className="text-red-600">*</span>
                  </Label>
                  <Input
                    id={`${azon}-lakcim`}
                    value={adat.address || ""}
                    onChange={(e) => ir({ address: e.target.value })}
                    placeholder={t ? "Irányítószám, település, utca, házszám" : "Postal code, city, street, number"}
                  />
                </div>
              </div>
            </div>
          );
        })}

        <p className="text-xs text-[color:var(--muted-foreground)]">
          {t
            ? "Ha egy adatot nem tud, írja meg a kapcsolattartó e-mail-címére, és kollégánk egyeztet Önnel. A hiányzó adat miatt az ügyintézés lassul."
            : "If you do not know a detail, contact us by e-mail and a colleague will help. Missing details slow down the process."}
        </p>
      </CardContent>
    </Card>
  );
}
