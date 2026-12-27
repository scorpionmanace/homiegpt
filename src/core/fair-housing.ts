const GROUP =
  '(?:white|black|asian|hispanic|latin[oax]|indian|chinese|mexican|arab|african[- ]american|jewish|muslim|christian|catholic|hindu|lgbtq?|gay|immigrants?|foreign(?:er)?s?|disabled|single mothers?)';
const PLURALS =
  '(?:whites|blacks|asians|hispanics|latin[oax]s|indians|chinese people|mexicans|arabs|african[- ]americans|jews|muslims|christians|catholics|hindus|gays|immigrants?|foreigners?|single mothers?)';
const PEOPLE = '(?:people|persons?|famil(?:y|ies)|neighbou?rs?|neighbou?rhoods?|area|community|communities|residents?|households?|folks|population|majority|enclave)';

const PATTERNS = [
  new RegExp(`\\b${GROUP}[- ]+(?:\\w+[- ]+)?${PEOPLE}\\b`, 'i'),
  // Plural groups only: "no Asians" is about people, "no white walls" is about walls.
  new RegExp(`\\b(?:no|few|fewer|without|avoid|away from|mostly|only)\\s+(?:\\w+\\s+)?(?:${PLURALS}|kids|children)\\b(?!['’])`, 'i'),
  /\b(?:racial|ethnic|religious)\s+(?:make-?up|mix|composition|majority|demographics?)\b/i,
  /\bdemographics?\b/i,
  /\bpeople like (?:me|us)\b/i,
];

export const FAIR_HOUSING_MESSAGE =
  "This tool can't search or rank homes by who lives nearby. Offer objective needs instead: commute, price, distance to a specific place, home features, flood or fire zones. A named place, such as one particular temple or school, is fine as a destination for commute or distance.";

/** True when a need describes the protected traits of residents rather than the home or a place. */
export function asksAboutResidents(text: string): boolean {
  return PATTERNS.some((p) => p.test(text));
}
