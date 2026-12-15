import { retrievePoscigContext, formatGroundedPromptContext } from "./retriever.ts";

const queries = [
  "POSCIG services",
  "POSCIG engagement models",
  "POSCIG case studies",
];

function printResult(query: string) {
  const result = retrievePoscigContext(query, { maxChunks: 5 });
  console.log("=".repeat(80));
  console.log(`Query: ${query}`);
  console.log(`Retrieved chunks: ${result.chunks.length}`);
  console.log(`Insufficient: ${result.insufficient ? "yes" : "no"}`);
  if (result.message) console.log(`Message: ${result.message}`);

  if (result.chunks.length === 0) {
    console.log("Page titles: (none)");
    console.log("Source URLs: (none)");
  } else {
    console.log("Chunks:");
    result.chunks.forEach((chunk, i) => {
      console.log(`  ${i + 1}. ${chunk.pageTitle}`);
      console.log(`     Source URL: ${chunk.sourceUrl}`);
      console.log(`     Route URL: ${chunk.routeUrl ?? "(none)"}`);
      console.log(`     Route ID: ${chunk.routeId ?? "(none)"}`);
      console.log(`     Score: ${chunk.score}`);
      console.log(`     Matched terms: ${chunk.matchedTerms.join(", ") || "(none)"}`);
      console.log(`     Excerpt: ${chunk.chunkText.slice(0, 180).replace(/\s+/g, " ")}${chunk.chunkText.length > 180 ? "..." : ""}`);
    });
  }

  const routeUrls = [...new Set([
    ...result.matchingRoutes.map((r) => r.url).filter(Boolean),
    ...result.chunks.map((c) => c.routeUrl).filter((v): v is string => Boolean(v)),
  ])];
  console.log("Relevant route URLs:");
  if (routeUrls.length === 0) console.log("  (none)");
  else routeUrls.forEach((url) => console.log(`  - ${url}`));

  // Grounded prompt context is generated to ensure formatter works (not printed in full).
  const promptContext = formatGroundedPromptContext(result.chunks, { query, matchingRoutes: result.matchingRoutes });
  console.log(`Grounded prompt context length: ${promptContext.length} chars`);
  console.log(`Grounded prompt includes insufficient marker: ${promptContext.includes("INSUFFICIENT_INFORMATION") ? "yes" : "no"}`);
}

for (const query of queries) {
  printResult(query);
}
