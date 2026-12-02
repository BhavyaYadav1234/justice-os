type Identifier = "AADHAAR" | "PAN" | "PHONE" | "CONTACT" | "PERSONAL";

const tokenPattern = /\[REDACTED_(?:AADHAAR|PAN|PHONE|CONTACT|PERSONAL)_\d+\]/g;

// Match explicit country-code numbers before the potentially overlapping 12-digit Aadhaar form.
const identifiers = new RegExp([
  /(?<contact>(?<![A-Z0-9._%+-])[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,253}\.[A-Z]{2,63}\b)/.source,
  /(?<personal>\b(?:patient(?: name)?|claimant(?: name)?|insured name|name|address|(?:claim|policy|member|medical record|patient) (?:id|number|no\.?))\s*:[^\r\n;]{1,180})/.source,
  /(?<international>(?<!\d)\+[1-9](?:[\t .-]*\(?\d\)?){7,14}(?!\d))/.source,
  /(?<aadhaar>(?<!\d)\d{4}[\s-]*\d{4}[\s-]*\d{4}(?!\d))/.source,
  /(?<pan>\b[A-Z]{5}\d{4}[A-Z]\b)/.source,
  /(?<mobile>(?<![\d+])(?:0[\t .-]*)?[6-9]\d{4}[\t .-]*\d{5}(?!\d))/.source,
  /(?<landline>(?<!\d)(?:\(0?[1-9]\d{1,3}\)|0[1-9]\d{1,3}[\t .-]+)[\t .-]*\d{3,4}[\t .-]*\d{3,4}(?!\d))/.source,
  /(?<formattedPhone>(?<!\d)(?:\(\d{3}\)[\t .-]*|\d{3}[\t .-]+)\d{3}[\t .-]+\d{4}(?!\d))/.source,
].join("|"), "gi");

export function createPiiRedactor(texts: Iterable<string>) {
  const reserved = new Set<string>();
  for (const text of texts) {
    for (const token of text.matchAll(tokenPattern)) reserved.add(token[0]);
  }

  const originals = new Map<string, string>();
  const tokens = new Map<string, string>();
  const sequence: Record<Identifier, number> = { AADHAAR: 0, PAN: 0, PHONE: 0, CONTACT: 0, PERSONAL: 0 };

  function redact(text: string): string {
    return text.replace(identifiers, (original, contact, personal, international, aadhaar, pan) => {
      const type = contact ? "CONTACT" : personal ? "PERSONAL"
        : international ? "PHONE" : aadhaar ? "AADHAAR" : pan ? "PAN" : "PHONE";
      const existing = tokens.get(original);
      if (existing) return existing;

      let token: string;
      do {
        token = `[REDACTED_${type}_${++sequence[type]}]`;
      } while (reserved.has(token));
      tokens.set(original, token);
      originals.set(token, original);
      return token;
    });
  }

  function rehydrate(text: string): string {
    return text.replace(tokenPattern, (token) => originals.get(token) ?? token);
  }

  return { redact, rehydrate };
}
