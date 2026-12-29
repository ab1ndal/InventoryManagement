import { withIndiaCode } from "../../lib/customers";

// Builds the PostgREST filter for the bill customer search.
// Characters that would break the filter syntax or act as wildcards are removed.
export const CUSTOMER_SEARCH_LIMIT = 8;

export const cleanSearchTerm = (term) =>
  String(term ?? "").replace(/[,()%\\"]/g, "").trim();

const NO_PHONE = "No Phone";

// How the bill names a customer. Staff and browsers put this text back in the search box,
// so the search below must be able to read it.
export const customerLabel = (c) =>
  `${`${c.first_name} ${c.last_name || ""}`.trim()} | ${c.phone || NO_PHONE}`;

function splitLabel(term) {
  const [name, phone = ""] = String(term ?? "").split("|").map((part) => part.trim());
  return { name, phone: phone === NO_PHONE ? "" : phone };
}

const isPhoneText = (text) => /^\+?[\d\s-]+$/.test(text);

// Phones are stored as +91 and ten digits. A whole number can be typed with a leading 0;
// a shorter part of one keeps its zeros.
const phoneDigits = (text) => {
  const digits = text.replace(/\D/g, "");
  return digits.length > 10 ? digits.replace(/^0+/, "") : digits;
};

// Starting values for "Add this customer": a number becomes the phone,
// otherwise the first word is the first name and the rest the last name.
export function customerDraftFromSearch(term) {
  const { name, phone } = splitLabel(term);
  if (isPhoneText(name)) return { phone: withIndiaCode(name.replace(/[\s-]/g, "")) };
  const [first, ...rest] = name.split(/\s+/);
  return {
    ...(name && { first_name: first, last_name: rest.join(" ") }),
    ...(phone && { phone: withIndiaCode(phone.replace(/[\s-]/g, "")) }),
  };
}

export function buildCustomerSearchFilter(term) {
  const label = splitLabel(term);
  if (isPhoneText(label.phone)) return `phone.ilike.%${phoneDigits(label.phone)}%`;
  const safe = cleanSearchTerm(label.name);
  if (!safe) return null;
  const parts = [
    `phone.ilike.%${(isPhoneText(safe) && phoneDigits(safe)) || safe}%`,
    `first_name.ilike.%${safe}%`,
    `last_name.ilike.%${safe}%`,
  ];
  // "First Last": first word against first name, last word against last name.
  const words = safe.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    parts.push(
      `and(first_name.ilike.%${words[0]}%,last_name.ilike.%${words[words.length - 1]}%)`,
    );
  }
  return parts.join(",");
}
