"use client";

import { useEffect, useState } from "react";
import { MapPin, MessageCircle } from "lucide-react";
import { formatCep } from "@/components/account/AddressFields";

const STORAGE_KEY = "frete-cep";
// Reserva, se o número de avisos não estiver configurado no painel.
const FALLBACK_WHATSAPP = "5511939213922";

export type FreightAddress = {
  street?: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  zip?: string;
};

let cachedNumber: Promise<string> | null = null;
/** WhatsApp da loja que recebe as consultas de frete (o mesmo dos avisos de pedido). */
function storeWhatsapp() {
  cachedNumber ??= fetch("/api/settings/public")
    .then((res) => res.json())
    .then((data) => String(data.freightWhatsapp ?? "") || FALLBACK_WHATSAPP)
    .catch(() => FALLBACK_WHATSAPP);
  return cachedNumber;
}

function waNumber(digits: string) {
  const d = digits.replace(/\D/g, "");
  return d.length <= 11 ? `55${d}` : d;
}

function freightMessage(a: FreightAddress) {
  const line1 = [a.street && `${a.street}${a.number ? `, ${a.number}` : ""}${a.complement ? ` - ${a.complement}` : ""}`, a.neighborhood]
    .filter(Boolean)
    .join(" - ");
  const line2 = [a.city && `${a.city}${a.state ? `/${a.state}` : ""}`, a.zip && `CEP ${formatCep(a.zip)}`]
    .filter(Boolean)
    .join(" - ");
  return [
    "Olá! Gostaria de saber o valor do frete para:",
    "",
    line1 ? `📍 ${line1}` : "",
    line2 ? `🏙️ ${line2}` : "",
  ]
    .filter((l, i, arr) => l !== "" || arr[i - 1] !== "")
    .join("\n")
    .trim();
}

/** Abre o WhatsApp da loja com a pergunta do frete. Abre a aba antes de esperar, pra não ser bloqueada. */
async function openFreightChat(getAddress: () => Promise<FreightAddress>) {
  const win = window.open("", "_blank");
  const [number, address] = await Promise.all([storeWhatsapp(), getAddress()]);
  const link = `https://wa.me/${waNumber(number)}?text=${encodeURIComponent(freightMessage(address))}`;
  if (win) win.location.href = link;
  else window.location.href = link;
}

const buttonClass =
  "flex items-center justify-center gap-2 rounded-xl bg-[#25D366] px-4 py-2.5 font-display text-white shadow-sm transition hover:brightness-95 disabled:opacity-60";

/**
 * Consulta de frete pelo WhatsApp da loja. Com endereço completo (checkout,
 * pedido) é só o botão; sem ele (produto, carrinho), pede o CEP antes.
 */
export function FreightWhatsappButton({
  address,
  label = "Informe seu CEP e consulte o frete com a loja:",
  className = "",
}: {
  address?: FreightAddress;
  label?: string;
  className?: string;
}) {
  const [cep, setCep] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    if (address) return;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && saved.length === 8) setCep(formatCep(saved));
    } catch {
      // sem armazenamento: só não lembra o CEP
    }
  }, [address]);

  if (address) {
    return (
      <button
        type="button"
        className={`${buttonClass} w-full ${className}`}
        onClick={() => openFreightChat(async () => address)}
      >
        <MessageCircle size={18} /> Consultar frete
      </button>
    );
  }

  async function consult() {
    const digits = cep.replace(/\D/g, "");
    if (digits.length !== 8) {
      setError("Digite um CEP válido (8 números).");
      return;
    }
    setError(null);
    setOpening(true);
    try {
      localStorage.setItem(STORAGE_KEY, digits);
    } catch {
      // sem armazenamento: só não lembra o CEP
    }
    try {
      await openFreightChat(async () => {
        // Completa rua, bairro e cidade pelo CEP (se não achar, manda só o CEP).
        try {
          const res = await fetch(`/api/cep/${digits}`);
          const data = await res.json();
          const a = data?.address;
          return a
            ? { street: a.street, neighborhood: a.neighborhood, city: a.city, state: a.state, zip: digits }
            : { zip: digits };
        } catch {
          return { zip: digits };
        }
      });
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className={className}>
      <label className="flex items-center gap-1 text-sm text-slate-700" htmlFor="frete-cep">
        <MapPin size={14} className="text-brand" />
        {label}
      </label>
      <div className="mt-2 flex flex-col gap-2">
        <input
          id="frete-cep"
          className="input"
          placeholder="00000-000"
          inputMode="numeric"
          value={cep}
          onChange={(e) => setCep(formatCep(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              consult();
            }
          }}
        />
        <button type="button" className={`${buttonClass} w-full`} onClick={consult} disabled={opening}>
          <MessageCircle size={18} /> Consultar frete
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  );
}
