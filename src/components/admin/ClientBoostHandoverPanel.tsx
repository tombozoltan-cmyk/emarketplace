"use client";

import { useState } from "react";
import { AlertTriangle, Check, Loader2, Send, X } from "lucide-react";
import { doc, updateDoc } from "firebase/firestore";

import { Button } from "@/components/ui/button";
import { firebaseAuth } from "@/lib/firebase-auth";
import { firestoreDb } from "@/lib/firebase";
import { buildIntakePayload, intakeInputFromContract, interestTypeOf, type IntakeProblem } from "@/lib/clientboost-intake";
import {
  handoverAcceptance,
  handoverFilePlan,
  idempotencyKeyFor,
  shareRoundingWarnings,
  type HandoverFile,
} from "@/lib/clientboost-handover";
import type { ContractData } from "@/lib/contract-types";

/**
 * Az adatátadás indítása az irodai felületről - GOMBBAL, nem a beküldés pillanatában magától.
 *
 * Miért nem automatikus: ez az egyetlen pont, ahol ügyfél-adat elhagyja a rendszert. Az első valódi
 * átadás előtt emberi szem kell rá, ezért a gomb ELŐSZÖR megmutatja, mi megy át és mi hiányzik, és
 * csak a külön megerősítés után indít.
 *
 * Amit a böngésző végez: az adat összeállítása (tiszta, kulcs nélküli leképezés). Amit nem: a hívás.
 * A ClientBoost-kulcs szerveroldali titok, ezért a tényleges átadás a `/api/clientboost/intake`
 * végponton fut, és az ellenőrzi az admin bejelentkezését is.
 */

type PanelProps = { contract: ContractData & { id: string }; onUpdated?: (mezo: ContractData["clientboostIntake"]) => void };

type Terv = {
  payload: Record<string, unknown>;
  problems: IntakeProblem[];
  files: HandoverFile[];
  acceptance?: { acceptedAt: string; acceptedTextVersion: string };
  idempotencyKey: string;
  osszegzes: { cegnev: string; tagok: number; tenylegesek: { nev: string; jogcim: string; arany: string }[] };
};

type Valasz = {
  intakeId?: string;
  created?: boolean;
  state?: "DRAFT" | "SUBMITTED" | "CLOSED";
  idempotencyKey?: string;
  steps?: { step: string; ok: boolean; detail?: string }[];
  error?: string;
};

const JOGCIM_SZOVEG: Record<string, string> = {
  DIRECT_OWNERSHIP: "közvetlen tulajdon",
  INDIRECT_OWNERSHIP: "közvetett tulajdon",
  VOTING_RIGHT: "szavazati jog",
  OTHER_CONTROL: "egyéb irányítás",
  DECISIVE_INFLUENCE: "meghatározó befolyás",
  SENIOR_OFFICER: "vezető tisztségviselő (Pmt. 3. § 38. f))",
};

function tervez(contract: ContractData & { id: string }): Terv {
  const { input, problems: osszeallitasi } = intakeInputFromContract(contract);
  const { payload, problems: torzsProblemak } = buildIntakePayload(input);
  const { files, problems: fajlProblemak } = handoverFilePlan(contract.uploadedDocuments, contract.uploadedDocumentPaths);
  const { acceptance, problems: elfogadasProblemak } = handoverAcceptance(contract.consent);

  return {
    payload,
    problems: [
      ...osszeallitasi,
      ...torzsProblemak,
      ...fajlProblemak,
      ...elfogadasProblemak,
      ...shareRoundingWarnings(input.beneficialOwners),
    ],
    files,
    acceptance,
    idempotencyKey: idempotencyKeyFor(contract.id, payload),
    osszegzes: {
      cegnev: input.companyFullName,
      tagok: input.members.length,
      tenylegesek: input.beneficialOwners.map((b) => ({
        nev: b.name || "(nincs megadva a neve)",
        jogcim: JOGCIM_SZOVEG[interestTypeOf(b)] || interestTypeOf(b),
        arany: b.effectiveShare === null ? "arány ismeretlen" : `${String(b.effectiveShare).replace(".", ",")}%`,
      })),
    },
  };
}

export function ClientBoostHandoverPanel({ contract, onUpdated }: PanelProps) {
  const [terv, setTerv] = useState<Terv | null>(null);
  const [fut, setFut] = useState(false);
  const [valasz, setValasz] = useState<Valasz | null>(null);
  const korabbi = contract.clientboostIntake;

  const indit = async () => {
    if (!terv) return;
    setFut(true);
    setValasz(null);
    try {
      const jegy = await firebaseAuth.currentUser?.getIdToken();
      if (!jegy) {
        setValasz({ error: "Nincs érvényes bejelentkezés. Jelentkezz be újra." });
        return;
      }
      const hivas = await fetch("/api/clientboost/intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idToken: jegy,
          contractId: contract.id,
          payload: terv.payload,
          files: terv.files,
          acceptance: terv.acceptance,
        }),
      });
      const eredmeny = (await hivas.json().catch(() => null)) as Valasz | null;
      if (!eredmeny) {
        setValasz({ error: `A végpont nem válaszolt értelmezhetően (HTTP ${hivas.status}).` });
        return;
      }
      setValasz(eredmeny);

      // Amit elindítottunk, azt a beadványra is felírjuk - különben egy javítás utáni ÚJ bekérésnél
      // nem lenne nyoma, hogy a korábbi ott maradt piszkozatban.
      if (eredmeny.intakeId) {
        const mezo: ContractData["clientboostIntake"] = {
          intakeId: eredmeny.intakeId,
          idempotencyKey: eredmeny.idempotencyKey || terv.idempotencyKey,
          state: eredmeny.state || "DRAFT",
          startedAt: new Date(),
          startedBy: firebaseAuth.currentUser?.email || undefined,
          steps: eredmeny.steps || [],
        };
        await updateDoc(doc(firestoreDb, "contracts", contract.id), { clientboostIntake: mezo });
        onUpdated?.(mezo);
      }
    } catch {
      setValasz({ error: "Az átadás nem indult el. Ellenőrizd a hálózatot, és próbáld újra." });
    } finally {
      setFut(false);
    }
  };

  return (
    <div className="bg-[color:var(--muted)]/20 rounded-lg p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <span className="text-sm font-semibold text-[color:var(--foreground)]">Adatátadás a smartszékhelynek</span>
          <p className="text-xs text-[color:var(--muted-foreground)]">
            Az átvilágítási adat átadása a másik rendszerünknek. Indítás előtt megmutatja, mi megy át.
          </p>
        </div>
        {terv ? (
          <Button size="sm" variant="outline" onClick={() => setTerv(null)} disabled={fut}>
            <X className="w-4 h-4 mr-2" />
            Bezárás
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setTerv(tervez(contract))}>
            <Send className="w-4 h-4 mr-2" />
            Átadás előnézete
          </Button>
        )}
      </div>

      {korabbi && (
        <div className="rounded-md border border-[color:var(--border)] bg-[color:var(--background)] p-2 text-xs">
          <p className="text-[color:var(--foreground)]">
            Ehhez a beadványhoz már indult átadás: <span className="font-mono">{korabbi.intakeId}</span> —{" "}
            {korabbi.state === "SUBMITTED" ? "beküldve" : korabbi.state === "CLOSED" ? "lezárva" : "piszkozat"}
            {korabbi.startedBy ? `, indította: ${korabbi.startedBy}` : ""}
          </p>
          {terv && korabbi.idempotencyKey !== terv.idempotencyKey && (
            <p className="mt-1 text-amber-700 dark:text-amber-300">
              Az adat a korábbi átadás óta MEGVÁLTOZOTT, ezért az indítás ÚJ bekérést hoz létre. A korábbi ott marad —
              ha az még piszkozat, a smartszékhelyen kell lezárni vagy törölni.
            </p>
          )}
        </div>
      )}

      {terv && (
        <div className="space-y-3 text-xs">
          <div className="rounded-md border border-[color:var(--border)] bg-[color:var(--background)] p-3 space-y-2">
            <p className="font-semibold text-[color:var(--foreground)]">Ami átmegy</p>
            <p>
              <span className="text-[color:var(--muted-foreground)]">Cég:</span> {terv.osszegzes.cegnev || "(nincs megadva)"} ·{" "}
              {terv.osszegzes.tagok} tag
            </p>
            <div>
              <p className="text-[color:var(--muted-foreground)]">
                Tényleges tulajdonosok ({terv.osszegzes.tenylegesek.length}):
              </p>
              {terv.osszegzes.tenylegesek.length === 0 ? (
                <p className="text-amber-700 dark:text-amber-300">egyet sem azonosítottunk — lásd a hiányokat</p>
              ) : (
                <ul className="mt-1 space-y-0.5">
                  {terv.osszegzes.tenylegesek.map((t, i) => (
                    <li key={i}>
                      • {t.nev} — {t.jogcim}, {t.arany}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="text-[color:var(--muted-foreground)]">Fájlok ({terv.files.length}):</p>
              {terv.files.length === 0 ? (
                <p>nincs feltöltött okmánymásolat</p>
              ) : (
                <ul className="mt-1 space-y-0.5">
                  {terv.files.map((f, i) => (
                    <li key={i}>
                      • {f.label} <span className="text-[color:var(--muted-foreground)]">({f.slot})</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p>
              <span className="text-[color:var(--muted-foreground)]">Elfogadás:</span>{" "}
              {terv.acceptance
                ? `${new Date(terv.acceptance.acceptedAt).toLocaleString("hu-HU")} · ${terv.acceptance.acceptedTextVersion}`
                : "nincs — a bekérés piszkozat marad"}
            </p>
          </div>

          {terv.problems.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950">
              <p className="flex items-center gap-1 font-semibold text-amber-800 dark:text-amber-200">
                <AlertTriangle className="w-3.5 h-3.5" />
                Ami hiányzik vagy figyelmet kér ({terv.problems.length})
              </p>
              <ul className="mt-1 space-y-1 text-amber-800 dark:text-amber-200">
                {terv.problems.map((p, i) => (
                  <li key={i}>
                    • <span className="font-medium">{p.field}:</span> {p.message}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-amber-800 dark:text-amber-200">
                Az átadás ettől elindul: a bekérés létrejön, és ami megvan, az átmegy. A hiányzó adat nélkül viszont a
                BEKÜLDÉS elbukik, és a bekérés piszkozat marad a smartszékhelyen.
              </p>
            </div>
          )}

          <div className="flex items-center gap-2">
            <Button size="sm" onClick={indit} disabled={fut}>
              {fut ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}
              {fut ? "Átadás folyamatban…" : "Átadás indítása"}
            </Button>
            <span className="text-[color:var(--muted-foreground)]">
              Ismételt indítás ugyanezzel az adattal nem hoz létre második bekérést.
            </span>
          </div>
        </div>
      )}

      {valasz && (
        <div className="rounded-md border border-[color:var(--border)] bg-[color:var(--background)] p-3 text-xs space-y-1">
          {valasz.error && <p className="font-semibold text-red-600 dark:text-red-400">{valasz.error}</p>}
          {valasz.intakeId && (
            <p className="text-[color:var(--foreground)]">
              Bekérés: <span className="font-mono">{valasz.intakeId}</span> ·{" "}
              {valasz.state === "SUBMITTED" ? "BEKÜLDVE" : "piszkozat"} ·{" "}
              {valasz.created ? "most jött létre" : "már létezett, nem jött létre új"}
            </p>
          )}
          {(valasz.steps || []).map((l, i) => (
            <p key={i} className={l.ok ? "text-green-700 dark:text-green-400" : "text-red-600 dark:text-red-400"}>
              {l.ok ? <Check className="inline w-3 h-3 mr-1" /> : <X className="inline w-3 h-3 mr-1" />}
              {l.step}
              {l.detail ? ` — ${l.detail}` : ""}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
