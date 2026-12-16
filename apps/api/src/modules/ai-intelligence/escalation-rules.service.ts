import type {
  IntelligenceClassification,
  IntelligenceResult,
} from "./ai-intelligence.types.ts";

export const MAX_CLASSIFIER_INPUT_CHARACTERS = 12_000;

const humanAssistancePatterns = [
  /\b(?:speak|talk|connect)\s+(?:me\s+)?(?:to|with)\s+(?:a\s+)?(?:human|person|agent|representative|manager|supervisor)\b/i,
  /\b(?:please|need|want|require)\s+(?:a\s+)?(?:human|person|agent|representative|manager|supervisor)\b/i,
  /\b(?:human|person|agent|representative|manager|supervisor)\s+(?:assistance|help|support|intervention)\b/i,
  /\b(?:real\s+person|live\s+agent|speak\s+to\s+someone|talk\s+to\s+someone)\b/i,
  /\b(?:please\s+)?escalate\s+(?:this|my|the)\b/i,
];

const legalRiskPattern =
  /\b(?:legal|lawsuit|litigation|attorney|lawyer|sue|regulator|regulatory|court|subpoena|cease\s+and\s+desist|discrimination|harassment|data\s+breach)\b/i;

function mandatoryReason(
  classification: IntelligenceClassification,
  sourceText: string,
): string | null {
  if (classification.intent === "angry_legal") {
    return "Mandatory escalation: angry or legally sensitive intent.";
  }
  if (classification.intent === "unknown") {
    return "Mandatory escalation: intent could not be safely determined.";
  }
  if (humanAssistancePatterns.some((pattern) => pattern.test(sourceText))) {
    return "Mandatory escalation: the sender explicitly requested human assistance.";
  }
  if (legalRiskPattern.test(sourceText)) {
    return "Mandatory escalation: legally sensitive language was detected.";
  }
  return null;
}

export function sourceTextForEvidence(input: {
  from: string;
  subject: string;
  bodyText: string | null;
}): string {
  return [input.from, input.subject, input.bodyText ?? ""].join("\n");
}

export function validateEntityEvidence(
  classification: IntelligenceClassification,
  sourceText: string,
): boolean {
  const source = sourceText.toLowerCase();
  return classification.entities.every((entity) => {
    const evidence = entity.evidence.toLowerCase();
    return (
      source.includes(evidence) &&
      evidence.includes(entity.value.toLowerCase())
    );
  });
}

export function enforceEscalation(
  classification: IntelligenceClassification,
  sourceText: string,
): IntelligenceClassification {
  const mandatory = mandatoryReason(classification, sourceText);
  if (mandatory) {
    return {
      ...classification,
      escalationRequired: true,
      escalationReason: mandatory,
    };
  }
  return classification;
}

export function createSafeFallback(input: {
  provider: "gemini";
  model: string;
  analyzedAt: Date;
}): IntelligenceResult {
  return {
    intent: "unknown",
    sentiment: "mixed",
    urgency: "high",
    leadIntent: "not_applicable",
    entities: [],
    escalationRequired: true,
    escalationReason: "Mandatory escalation: classification was unavailable.",
    confidence: 0,
    explanation:
      "Automated classification was unavailable; human review is required.",
    provider: input.provider,
    model: input.model,
    promptVersion: "email-intelligence-v1",
    analyzedAt: input.analyzedAt.toISOString(),
    fallback: true,
  };
}
