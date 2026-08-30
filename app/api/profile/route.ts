import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { getProfile, updateProfile, decodeProfile } from "@/services/profile.service";

export const dynamic = "force-dynamic";

export async function GET() {
  const profile = await getProfile();
  const decoded = decodeProfile(profile ?? {});
  return ok({ profile, decoded });
}

export async function PUT(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return err("Invalid body");

  try {
    const updated = await updateProfile(body);
    return ok({ profile: updated, decoded: decodeProfile(updated ?? {}) });
  } catch (e) {
    return err("Failed to update profile", 500, (e as Error).message);
  }
}
