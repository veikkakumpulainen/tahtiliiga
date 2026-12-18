import LegalPage from "../components/LegalPage";
import { privacySections } from "../lib/legalContent";

export default function PrivacyPolicyScreen() {
  return <LegalPage title="Tietosuojaseloste" sections={privacySections} />;
}
