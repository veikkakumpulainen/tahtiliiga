import LegalPage from "../components/LegalPage";
import { termsSections } from "../lib/legalContent";

export default function TermsScreen() {
  return <LegalPage title="Käyttöehdot" sections={termsSections} />;
}
