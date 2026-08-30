import { prisma } from "@/database/client";

/**
 * Profile + preferences management.
 */
export async function getProfile(includeSkills = false) {
  const profile = await prisma.userProfile.findFirst({
    orderBy: { createdAt: "asc" },
    include: includeSkills ? { userSkills: true } : undefined,
  });
  return profile;
}

/** Update profile fields (preferences + personal). Null/undefined fields are left untouched. */
export async function updateProfile(input: Record<string, unknown>) {
  const profile = await getProfile();
  const id = profile?.id;
  if (!id) {
    const created = await prisma.userProfile.create({ data: {} });
    return updateProfileFields(created.id, input);
  }
  return updateProfileFields(id, input);
}

async function updateProfileFields(id: string, input: Record<string, unknown>) {
  const data: Record<string, unknown> = {};
  const stringFields = [
    "fullName", "email", "phone", "location", "linkedin", "github", "portfolio",
    "summary", "currentCompany", "currentTitle", "workAuthorization",
    "noticePeriod", "expectedSalary", "salaryCurrency",
    "targetRoles", "preferredTech", "preferredLocations", "workModes",
    "preferredCompanies", "excludeCompanies", "jobPortals",
    "preferredCompanyCountries", "formAnswerMap",
  ];
  const arrFields = [
    "targetRoles", "preferredTech", "preferredLocations", "workModes",
    "preferredCompanies", "excludeCompanies", "jobPortals",
    "preferredCompanyCountries",
  ];

  for (const k of Object.keys(input)) {
    const v = (input as Record<string, unknown>)[k];
    if (v === undefined || v === null) continue;
    if (k === "yearsExperience" || k === "minSalary" || k === "maxSalary" || k === "applicationFrequencyLimit") {
      data[k] = Number(v);
      continue;
    }
    if (k === "sponsorship" || k === "relocation") {
      data[k] = Boolean(v);
      continue;
    }
    if (arrFields.includes(k)) {
      data[k] = Array.isArray(v) ? JSON.stringify(v) : v;
      continue;
    }
    if (stringFields.includes(k)) {
      data[k] = typeof v === "string" ? v : JSON.stringify(v);
    }
  }

  if (Object.keys(data).length === 0) return getProfile();

  return prisma.userProfile.update({
    where: { id },
    data,
  });
}

/** JSON decode preference arrays into usable form. */
export function decodeProfile(profile: {
  targetRoles?: string | null;
  preferredTech?: string | null;
  preferredLocations?: string | null;
  workModes?: string | null;
  preferredCompanies?: string | null;
  excludeCompanies?: string | null;
  jobPortals?: string | null;
  preferredCompanyCountries?: string | null;
}) {
  const parse = (s: string | null | undefined) => {
    if (!s) return [];
    try {
      const v = JSON.parse(s);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  };
  return {
    targetRoles: parse(profile.targetRoles),
    preferredTech: parse(profile.preferredTech),
    preferredLocations: parse(profile.preferredLocations),
    workModes: parse(profile.workModes),
    preferredCompanies: parse(profile.preferredCompanies),
    excludeCompanies: parse(profile.excludeCompanies),
    jobPortals: parse(profile.jobPortals),
    preferredCompanyCountries: parse(profile.preferredCompanyCountries),
  };
}
