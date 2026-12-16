import type { AutomationEvent } from "./rules.execution.types.ts";
import type { AutomationConditions } from "./rules.execution.validation.ts";

export function matchesAutomationConditions(
  event: AutomationEvent,
  conditions: AutomationConditions,
): boolean {
  return conditions.all.every((condition) => {
    switch (condition.field) {
      case "message.hasSubject":
        return event.type === "inbound_message.received" &&
          event.message.hasSubject === condition.value;
      case "conversation.hasLead":
        return event.type === "inbound_message.received" &&
          event.conversation.hasLead === condition.value;
      case "message.receivedAt": {
        if (event.type !== "inbound_message.received") return false;
        const eventTime = Date.parse(event.message.receivedAt);
        const conditionTime = Date.parse(condition.value);
        return condition.operator === "before"
          ? eventTime < conditionTime
          : eventTime > conditionTime;
      }
      case "analysis.intent":
        return event.type === "ai_intelligence.completed" &&
          event.analysis.intent === condition.value;
      case "analysis.urgency":
        return event.type === "ai_intelligence.completed" &&
          event.analysis.urgency === condition.value;
      case "analysis.escalationRequired":
        return event.type === "ai_intelligence.completed" &&
          event.analysis.escalationRequired === condition.value;
      case "analysis.fallback":
        return event.type === "ai_intelligence.completed" &&
          event.analysis.fallback === condition.value;
      case "analysis.confidence":
        if (event.type !== "ai_intelligence.completed") return false;
        return condition.operator === "gte"
          ? event.analysis.confidence >= condition.value
          : event.analysis.confidence <= condition.value;
    }
  });
}
