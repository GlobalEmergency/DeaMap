import Link from "next/link";

import { emergencyCall } from "@/lib/emergency";

const ERC_GUIDELINES =
  "https://www.erc.edu/science-research/guidelines/guidelines-2025/guidelines-2025-english";

/**
 * The steps of the existing guide, in short. No clinical advice of its own. The number to call is
 * that of the country of the page; pages of several countries give none.
 */
export function HowToUse({ countryCode }: { countryCode?: string }) {
  const call = emergencyCall(countryCode);
  return (
    <>
      <h2>Cómo usar un DEA</h2>
      <ol>
        <li>
          <strong>{call.charAt(0).toUpperCase() + call.slice(1)}.</strong> Pon el altavoz y sigue lo
          que te indiquen.
        </li>
        <li>
          Inicia la <strong>reanimación cardiopulmonar (RCP)</strong> mientras alguien trae el
          desfibrilador.
        </li>
        <li>
          Enciende el DEA y <strong>sigue sus instrucciones de voz</strong>.
        </li>
        <li>Continúa hasta que llegue la ayuda.</li>
      </ol>
      <p>
        Cada minuto de retraso en la desfibrilación reduce la probabilidad de supervivencia (
        <a href={ERC_GUIDELINES} rel="noopener">
          Consejo Europeo de Resucitación, guías 2025
        </a>
        ). Lee la <Link href="/guia/como-usar-desfibrilador">guía para usar un desfibrilador</Link>.
      </p>
    </>
  );
}
