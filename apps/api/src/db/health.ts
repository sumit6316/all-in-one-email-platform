import { prisma } from "./prisma.ts";

export async function checkDatabaseHealth(
  query: () => Promise<unknown> = () => prisma.$queryRawUnsafe("SELECT 1"),
): Promise<boolean> {
  await query();
  return true;
}
