import type { Metadata } from "next";

import { LegalDocumentPage } from "@/components/legal/LegalDocumentPage";
import { aszfHuV30 } from "@/lib/legal/aszf-hu-v3.0";
import { LEGAL_DOCUMENTS } from "@/lib/legal/registry";

const VERSION = LEGAL_DOCUMENTS.terms.versions.find((v) => v.version === "3.0");
if (!VERSION) throw new Error("Az ÁSZF 3.0 verzió hiányzik a registry-ből.");

export const metadata: Metadata = {
  title: "Általános Szerződési Feltételek, 3.0 (archív) | E-Marketplace Kft.",
  description:
    "Az E-Marketplace Szolgáltató Kft. Általános Szerződési Feltételeinek 3.0 verziója, archív változat, a korábban megkötött szerződésekhez.",
  // Az archív szöveg nem a hatályos oldal duplikátuma legyen a keresőben.
  robots: { index: false, follow: true },
  alternates: {
    canonical: "https://e-marketplace.hu/aszf/3.0",
    languages: {
      hu: "https://e-marketplace.hu/aszf/3.0",
      en: "https://e-marketplace.hu/en/terms/3.0",
    },
  },
};

export default function AszfArchiveV30Page() {
  return <LegalDocumentPage kind="terms" content={aszfHuV30} archiveVersion={VERSION} />;
}
