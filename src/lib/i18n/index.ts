import { en } from "./en";
import { es, type Messages } from "./es";
import { pt } from "./pt";

export type Locale = "es" | "en" | "pt";
const DICTS: Record<Locale, Messages> = { es, en, pt };

export function getMessages(locale: string | null | undefined): Messages {
  return DICTS[(locale as Locale) ?? "es"] ?? es;
}
export type { Messages };
