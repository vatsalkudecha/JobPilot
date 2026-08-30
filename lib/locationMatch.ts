// Deterministic location classification for job postings.
// Only classifies what is explicitly present in the text; unknown stays unknown.

export type LocationBucket =
  | "INDIA"
  | "REMOTE_INDIA"
  | "REMOTE_WORLDWIDE"
  | "REMOTE_EMEA"
  | "REMOTE_EUROPE"
  | "REMOTE_APAC"
  | "REMOTE_US"
  | "REMOTE_INTERNATIONAL"
  | "OTHER";

export const LOCATION_BUCKETS: LocationBucket[] = [
  "INDIA",
  "REMOTE_INDIA",
  "REMOTE_WORLDWIDE",
  "REMOTE_EMEA",
  "REMOTE_EUROPE",
  "REMOTE_APAC",
  "REMOTE_US",
  "REMOTE_INTERNATIONAL",
  "OTHER",
];

export interface LocationSignal {
  raw: string;
  remote: boolean | undefined;
  hybrid: boolean;
  onSite: boolean;
  india: boolean | undefined;
  worldwide: boolean | undefined;
  /** Explicit country names found in the text. */
  countries: string[];
  /** Explicit regions found in the text (WORLDWIDE, EMEA, EUROPE, APAC, US, ...). */
  regions: string[];
  /** Country/region the posting appears restricted to, if stated. */
  restrictedTo: string | undefined;
  /** Ordered buckets this posting belongs to (primary first). */
  buckets: LocationBucket[];
}

const COUNTRY_BY_NAME: Record<string, string> = {
  india: "India",
  us: "United States",
  usa: "United States",
  "united states": "United States",
  america: "United States",
  uk: "United Kingdom",
  england: "United Kingdom",
  "united kingdom": "United Kingdom",
  canada: "Canada",
  australia: "Australia",
  anz: "Australia / New Zealand",
  singapore: "Singapore",
  germany: "Germany",
  france: "France",
  netherlands: "Netherlands",
  ireland: "Ireland",
  poland: "Poland",
  spain: "Spain",
  portugal: "Portugal",
  italy: "Italy",
  sweden: "Sweden",
  denmark: "Denmark",
  finland: "Finland",
  norway: "Norway",
  brazil: "Brazil",
  mexico: "Mexico",
  japan: "Japan",
  china: "China",
  "new zealand": "New Zealand",
};

const REGION_BY_NAME: Record<string, string> = {
  worldwide: "WORLDWIDE",
  global: "WORLDWIDE",
  "any country": "WORLDWIDE",
  anywhere: "WORLDWIDE",
  "around the world": "WORLDWIDE",
  "all countries": "WORLDWIDE",
  emea: "EMEA",
  "europe / middle east / africa": "EMEA",
  europe: "EUROPE",
  eee: "EUROPE",
  eu: "EUROPE",
  apac: "APAC",
  "asia pacific": "APAC",
  asiapacific: "APAC",
  "asia-pacific": "APAC",
  asia: "APAC",
  "south asia": "APAC",
  latam: "LATAM",
  "latin america": "LATAM",
  us: "US",
  usa: "US",
  "u.s.": "US",
  "north america": "NORTH_AMERICA",
};

function norm(s: string | null | undefined): string {
  return (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}

function titleCase(s: string): string {
  return s
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

const REMOTE_RE =
  /\bremote\b|remote[- ]first|work from home|\bwfh\b|fully remote|telecommute|100% remote/i;
const HYBRID_RE = /\bhybrid\b/i;
const ON_SITE_RE = /\bon[- ]?site\b|\bin[- ]office\b|\bin office\b|\boffice\b|\bon campus\b/i;
const INDIA_RE = /\bindia\b|\bindian\b/i;
const INDIAN_CITY_RE =
  /\b(bengaluru|bangalore|mumbai|bombay|new delhi|delhi NCR|gurugram|gurgaon|noida|hyderabad|secunderabad|pune|chennai|madras|kochi|cochin|thiruvananthapuram|trivandrum|kolkata|calcutta|ahmedabad|gandhinagar|jaipur|chandigarh|indore|bhopal|lucknow|kanpur|surat|nagpur|coimbatore|mysuru|mysore|visakhapatnam|vizag|bhubaneswar|nashik|lucknow)\b|\b(karnataka|maharashtra|tamil nadu|telangana|andhra pradesh|uttar pradesh|gujarat|rajasthan|punjab|haryana|kerala|west bengal|odisha|madhya pradesh|goa)\b/i;
const WORLDWIDE_RE =
  /\bworldwide\b|\bglobal\b|any country|anywhere in the world|around the world|all countries|\bremote\b[^.]{0,40}\banywhere\b/i;

/**
 * Classify a free-text location string into structured, evidence-based signals.
 */
export function classifyLocation(
  text?: string | null,
  workMode?: string | null
): LocationSignal {
  const raw = (text ?? trimNull(workModeFrom(workMode))).trim();
  const wm = (workMode ?? "").toUpperCase();

  const remoteWord = REMOTE_RE.test(raw);
  const hybrid = HYBRID_RE.test(raw);
  const onSiteWord = ON_SITE_RE.test(raw);
  const worldwide = WORLDWIDE_RE.test(raw);
  const india = INDIA_RE.test(raw) || INDIAN_CITY_RE.test(raw) || undefined;

  const remote =
    wm === "REMOTE" ? true : wm === "ON_SITE" ? false : remoteWord || undefined;

  const countries: string[] = [];
  const regions: string[] = [];
  const found: { name: string; index: number }[] = [];

  for (const [key, label] of Object.entries(COUNTRY_BY_NAME)) {
    const idx = raw.toLowerCase().indexOf(key);
    if (idx !== -1) found.push({ name: label, index: idx });
  }
  for (const [key, region] of Object.entries(REGION_BY_NAME)) {
    if (raw.toLowerCase().includes(key)) regions.push(region);
  }

  found.sort((a, b) => a.index - b.index);
  for (const f of found) {
    if (!countries.includes(f.name)) countries.push(f.name);
  }
  if (india) countries.unshift("India");
  const uniqueRegions = [...new Set(regions)];
  regions.length = 0;
  regions.push(...uniqueRegions);

  let restrictedTo: string | undefined;
  if (/\bonly\b/i.test(raw)) {
    const onlyIdx = raw.toLowerCase().lastIndexOf("only");
    let nearest: { label: string; dist: number } | undefined;
    for (const [key, label] of Object.entries({
      ...COUNTRY_BY_NAME,
      ...REGION_BY_NAME,
    })) {
      const idx = raw.toLowerCase().indexOf(key);
      if (idx === -1) continue;
      const dist = Math.abs(idx - onlyIdx);
      if (!nearest || dist < nearest.dist) nearest = { label, dist };
    }
    if (nearest && nearest.dist <= 12) restrictedTo = nearest.label;
  } else if (/restricted to|limited to|must be based in|based in|located in|within /i.test(raw)) {
    const m = raw.match(
      /(?:restricted|limited|based|located|within)\s+to?\s+([a-zA-Z][a-zA-Z /-]*?)(?:,|\.|;|$)/i
    );
    if (m) {
      const phrase = m[1].trim().toLowerCase();
      const matched =
        COUNTRY_BY_NAME[phrase] ??
        Object.entries(COUNTRY_BY_NAME).find(([k]) =>
          phrase.includes(k)
        )?.[1] ??
        REGION_BY_NAME[phrase];
      if (matched) restrictedTo = matched;
    }
  }

  const buckets = computeBuckets({
    remote,
    hybrid,
    onSite: onSiteWord,
    india,
    worldwide,
    countries,
    regions,
    restrictedTo,
  });

  return {
    raw,
    remote,
    hybrid,
    onSite: onSiteWord,
    india,
    worldwide,
    countries,
    regions: regions.length === 0 && worldwide ? ["WORLDWIDE"] : regions,
    restrictedTo,
    buckets,
  };
}

function trimNull(s: string | undefined): string {
  return s ?? "";
}

function workModeFrom(wm: string | null | undefined): string | undefined {
  return wm ?? undefined;
}

interface BucketInput {
  remote: boolean | undefined;
  hybrid: boolean;
  onSite: boolean;
  india: boolean | undefined;
  worldwide: boolean | undefined;
  countries: string[];
  regions: string[];
  restrictedTo?: string;
}

function computeBuckets(i: BucketInput): LocationBucket[] {
  const out: LocationBucket[] = [];
  const remote = i.remote === true || i.hybrid;
  const regionSet = new Set(i.regions.map((r) => r.toUpperCase()));
  const countrySet = new Set(i.countries);

  // Non-remote roles.
  if (remote === false) {
    if (i.india || countrySet.has("India")) {
      out.push("INDIA");
    } else if (i.countries.length > 0) {
      out.push("OTHER");
    }
  }

  if (remote) {
    if (i.india || countrySet.has("India")) {
      out.push("REMOTE_INDIA");
    } else if (i.worldwide || regionSet.has("WORLDWIDE")) {
      out.push("REMOTE_WORLDWIDE");
    } else if (regionSet.has("EMEA")) {
      out.push("REMOTE_EMEA");
    } else if (regionSet.has("EUROPE")) {
      out.push("REMOTE_EUROPE");
    } else if (regionSet.has("APAC")) {
      out.push("REMOTE_APAC");
    } else if (regionSet.has("US") || regionSet.has("NORTH_AMERICA")) {
      out.push("REMOTE_US");
    } else if (i.countries.length > 0) {
      out.push("REMOTE_INTERNATIONAL");
    } else if (out.length === 0 && (i.remote === true || i.hybrid)) {
      out.push("REMOTE_INTERNATIONAL");
    } else {
      out.push("OTHER");
    }
  }

  if (out.length === 0) out.push("OTHER");
  return [...new Set(out)];
}