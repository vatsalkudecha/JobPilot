import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { seedSourcesFromConfig } from "@/services/job-sources.service";

const prisma = new PrismaClient();

async function main() {
  // Default portals with safe automation levels.
  const portals = [
    { name: "Manual", automationLevel: "ASSISTED", requiresAuth: false, hasApi: false, notes: "User-pasted URL or JD" },
    { name: "LinkedIn", automationLevel: "MANUAL", requiresAuth: true, hasApi: false, notes: "Automation restricted by ToS; use Assisted Apply" },
    { name: "Naukri", automationLevel: "MANUAL", requiresAuth: true, hasApi: false, notes: "Use Assisted Apply" },
    { name: "Indeed", automationLevel: "MANUAL", requiresAuth: false, hasApi: false, notes: "Use Assisted Apply" },
    { name: "Company Careers", automationLevel: "ASSISTED", requiresAuth: false, hasApi: false, notes: "Open application page for assisted fill" },
  ];

  for (const p of portals) {
    await prisma.portal.upsert({
      where: { name: p.name },
      update: {},
      create: p,
    });
  }

  // Job Source Registry: upsert from config (all unverified/manual until verified).
  await seedSourcesFromConfig();

  // Default profile with sensible empty preferences.
  const profileCount = await prisma.userProfile.count();
  if (profileCount === 0) {
    await prisma.userProfile.create({
      data: {
        targetRoles: JSON.stringify([]),
        preferredTech: JSON.stringify([]),
        preferredLocations: JSON.stringify([
          "India",
          "Remote India",
          "Remote Worldwide",
          "Remote EMEA",
          "Remote Europe",
          "Remote APAC",
        ]),
        workModes: JSON.stringify([]),
        preferredCompanies: JSON.stringify([]),
        excludeCompanies: JSON.stringify([]),
        jobPortals: JSON.stringify(["Manual"]),
        preferredCompanyCountries: JSON.stringify([
          "India",
          "United States",
          "United Kingdom",
          "Europe",
          "Canada",
          "Australia",
          "Singapore",
        ]),
        formAnswerMap: JSON.stringify({}),
      },
    });
  }

  console.log("Seed complete.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });