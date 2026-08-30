import { NextRequest } from "next/server";
import { ok, err } from "@/lib/api";
import { deleteAllData } from "@/services/data.service";

export const dynamic = "force-dynamic";

export async function DELETE(_req: NextRequest) {
  try {
    const result = await deleteAllData();
    return ok(result);
  } catch (e) {
    return err("Failed to delete all data", 500, (e as Error).message);
  }
}
