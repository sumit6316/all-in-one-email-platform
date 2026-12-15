import { checkDatabaseHealth } from "../src/db/health.ts";
import { prisma } from "../src/db/prisma.ts";

let failed = false;

try {
  await checkDatabaseHealth();
} catch {
  failed = true;
} finally {
  try {
    await prisma.$disconnect();
  } catch {
    failed = true;
  }
}

if (failed) {
  console.error("Database connectivity check failed.");
  process.exitCode = 1;
} else {
  console.log("Database connectivity check succeeded.");
}
