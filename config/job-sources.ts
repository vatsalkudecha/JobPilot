// Job Source Registry — initial seed configuration.
//
// The DATABASE `Portal` table is the runtime source of truth. This file is only
// used to seed/upsert initial records (see prisma/seed.ts and
// services/job-sources.service.ts). Toggling `enabled`, `verified`, and health
// fields happen in the DB, never here.
//
// SAFETY: No source is considered scrapable until it is both `verified` and
// `enabled`. All entries ship as verified=false / enabled=false /
// discoveryMethod=MANUAL. We never bypass CAPTCHA, bot detection, auth, rate
// limits, or robots/access restrictions, and never auto-submit applications
// (L5 user approval is always required).

import { z } from "zod";

export const JOB_SOURCE_TYPES = [
  "INDIA_PRODUCT",
  "INTERNATIONAL_PRODUCT",
  "REMOTE_FIRST",
  "COMPANY_CAREERS",
  "AGGREGATOR",
  "MANUAL",
] as const;

export type JobSourceType = (typeof JOB_SOURCE_TYPES)[number];

export const JOB_SOURCE_SCHEMA = z.object({
  id: z.string().min(1),
  company: z.string().min(1),
  sourceType: z.enum(JOB_SOURCE_TYPES),
  careersUrl: z.string().optional(),
  country: z.string().optional(),
  enabled: z.boolean().default(false),
  verified: z.boolean().default(false),
  discoveryMethod: z
    .enum([
      "MANUAL",
      "PUBLIC_PAGE",
      "OFFICIAL_API",
      "GREENHOUSE",
      "LEVER",
      "ASSISTED_BROWSER",
    ])
    .default("MANUAL"),
  allowedAutomationLevel: z
    .enum(["L1", "L2", "L3", "L4", "L5", "L6"])
    .default("L4"),
  targetRoles: z.array(z.string()).default([]),
  notes: z.string().optional(),
});

export type JobSource = z.infer<typeof JOB_SOURCE_SCHEMA>;

export function validateJobSources(sources: JobSource[]): JobSource[] {
  const ids = new Set<string>();
  const companies = new Set<string>();
  const validated = [];
  for (const s of sources) {
    const parsed = JOB_SOURCE_SCHEMA.parse(s);
    if (ids.has(parsed.id)) {
      throw new Error(`Duplicate job source id: ${parsed.id}`);
    }
    if (companies.has(parsed.company)) {
      throw new Error(`Duplicate job source company: ${parsed.company}`);
    }
    ids.add(parsed.id);
    companies.add(parsed.company);
    validated.push(parsed);
  }
  return validated;
}

const TARGET_ROLES = [
  "Backend Engineer",
  "Backend Developer",
  "Software Engineer",
  "Software Developer",
  "Full Stack Engineer",
  "Full Stack Developer",
  "Software Development Engineer",
  "SDE",
  "Frontend Engineer",
  "Frontend Developer",
  "Platform Engineer",
  "DevOps Engineer",
];

function source(
  id: string,
  company: string,
  sourceType: JobSourceType,
  careersUrl: string,
  country: string,
  notes?: string
): JobSource {
  return {
    id,
    company,
    sourceType,
    careersUrl,
    country,
    enabled: false,
    verified: false,
    discoveryMethod: "MANUAL",
    allowedAutomationLevel: "L4",
    targetRoles: TARGET_ROLES,
    notes,
  };
}

/**
 * Full initial company registry. Company HQ (country / sourceType) is
 * informational only — job-level location/eligibility decides whether a posting
 * is eligible, never the company's headquarters.
 */
const RAW_SOURCES: JobSource[] = [
  // --- India-headquartered product companies ---
  source("flipkart", "Flipkart", "INDIA_PRODUCT", "https://www.flipkartcareers.com/", "India",
    "On-site/hybrid Bangalore; verify India remote policies."),
  source("razorpay", "Razorpay", "INDIA_PRODUCT", "https://razorpay.com/jobs/", "India",
    "Hybrid Bangalore; remote possible for some roles."),
  source("phonepe", "PhonePe", "INDIA_PRODUCT", "https://careers.phonepe.com/", "India"),
  source("swiggy", "Swiggy", "INDIA_PRODUCT", "https://careers.swiggy.com/", "India"),
  source("meesho", "Meesho", "INDIA_PRODUCT", "https://careers.meesho.com/", "India",
    "Remote-first for many engineering roles."),
  source("cred", "CRED", "INDIA_PRODUCT", "https://careers.cred.club/", "India",
    "Hybrid Bangalore."),
  source("groww", "Groww", "INDIA_PRODUCT", "https://groww.in/careers", "India"),
  source("zepto", "Zepto", "INDIA_PRODUCT", "https://www.zeptonow.com/careers", "India",
    "In-person/hybrid Bangalore & Mumbai."),
  source("chargebee", "Chargebee", "INDIA_PRODUCT", "https://www.chargebee.com/careers/", "India",
    "Remote-first; HQ Chennai but hires remote across India."),

  // --- International product companies (large India engineering presence) ---
  source("microsoft", "Microsoft", "INTERNATIONAL_PRODUCT", "https://careers.microsoft.com/", "United States",
    "Huge India (Hyderabad/Bangalore/Noida) presence; verify India eligibility per role."),
  source("amazon", "Amazon", "INTERNATIONAL_PRODUCT", "https://www.amazon.jobs/", "United States"),
  source("google", "Google", "INTERNATIONAL_PRODUCT", "https://careers.google.com/", "United States"),
  source("adobe", "Adobe", "INTERNATIONAL_PRODUCT", "https://careers.adobe.com/", "United States"),
  source("atlassian", "Atlassian", "INTERNATIONAL_PRODUCT", "https://www.atlassian.com/company/careers", "Australia",
    "India remote-friendly for many engineering roles."),
  source("uber", "Uber", "INTERNATIONAL_PRODUCT", "https://www.uber.com/careers/", "United States"),
  source("oracle", "Oracle", "INTERNATIONAL_PRODUCT", "https://careers.oracle.com/", "United States"),
  source("salesforce", "Salesforce", "INTERNATIONAL_PRODUCT", "https://www.salesforce.com/company/careers/", "United States"),
  source("servicenow", "ServiceNow", "INTERNATIONAL_PRODUCT", "https://careers.servicenow.com/", "United States"),
  source("nvidia", "NVIDIA", "INTERNATIONAL_PRODUCT", "https://www.nvidia.com/en-us/about-nvidia/careers/", "United States"),
  source("cisco", "Cisco", "INTERNATIONAL_PRODUCT", "https://jobs.cisco.com/", "United States"),
  source("sap", "SAP", "INTERNATIONAL_PRODUCT", "https://jobs.sap.com/", "Germany"),
  source("paypal", "PayPal", "INTERNATIONAL_PRODUCT", "https://www.paypal.com/careers", "United States"),
  source("walmart-global-tech", "Walmart Global Tech", "INTERNATIONAL_PRODUCT", "https://careers.walmart.com/", "United States"),
  source("agoda", "Agoda", "INTERNATIONAL_PRODUCT", "https://careersatagoda.com/", "Singapore",
    "Large Bangalore presence; many remote-friendly roles."),

  // --- Remote-first companies ---
  source("browserstack", "BrowserStack", "REMOTE_FIRST", "https://www.browserstack.com/careers", "Ireland",
    "Remote-first, India-heavy workforce."),
  source("postman", "Postman", "REMOTE_FIRST", "https://www.postman.com/company/careers/", "United States",
    "Remote-first, India-heavy workforce."),

  // --- Other well-known remote-friendly / international product companies ---
  source("freshworks", "Freshworks", "INTERNATIONAL_PRODUCT", "https://www.freshworks.com/company/careers/", "India",
    "HQ Chennai; remote-friendly engineering."),
  source("zoho", "Zoho", "INDIA_PRODUCT", "https://www.zohocorp.com/careers", "India",
    "Office-based Chennai/Tenkasi/etc."),
];

export const JOB_SOURCES: JobSource[] = validateJobSources(RAW_SOURCES);