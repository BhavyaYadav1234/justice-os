type Identifier = "AADHAAR" | "PAN" | "PHONE";

const tokenPattern = /\[REDACTED_(?:AADHAAR|PAN|PHONE)_\d+\]/g;

// Match explicit country-code numbers before the potentially overlapping 12-digit Aadhaar form.
const identifiers = new RegExp([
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
  const sequence: Record<Identifier, number> = { AADHAAR: 0, PAN: 0, PHONE: 0 };

  function redact(text: string): string {
    return text.replace(identifiers, (original, international, aadhaar, pan) => {
      const type = international ? "PHONE" : aadhaar ? "AADHAAR" : pan ? "PAN" : "PHONE";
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
