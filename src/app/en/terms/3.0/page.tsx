import type { Metadata } from "next";

import { LegalDocumentPage } from "@/components/legal/LegalDocumentPage";
import { gtcEnV30 } from "@/lib/legal/gtc-en-v3.0";
import { LEGAL_DOCUMENTS } from "@/lib/legal/registry";

const VERSION = LEGAL_DOCUMENTS.terms.versions.find((v) => v.version === "3.0");
if (!VERSION) throw new Error("GTC version 3.0 is missing from the registry.");

export const metadata: Metadata = {
  title: "General Terms and Conditions, 3.0 (archive) | E-Marketplace Kft.",
  description:
    "Version 3.0 of the General Terms and Conditions of E-Marketplace Szolgáltató Kft., archived version for contracts concluded earlier.",
  // The archived text must not compete with the page in force in search results.
  robots: { index: false, follow: true },
  alternates: {
    canonical: "https://e-marketplace.hu/en/terms/3.0",
    languages: {
      hu: "https://e-marketplace.hu/aszf/3.0",
      en: "https://e-marketplace.hu/en/terms/3.0",
    },
  },
};

export default function TermsArchiveV30Page() {
  return <LegalDocumentPage kind="terms" content={gtcEnV30} archiveVersion={VERSION} />;
}
