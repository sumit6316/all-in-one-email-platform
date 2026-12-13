import type {
  ActivityEvent,
  DashboardMetric,
  DashboardSnapshot,
  DeliverabilitySummary,
  PriorityAlert,
  SystemStatus,
} from "@/types/dashboard"

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

const ALERTS: Array<Omit<PriorityAlert, "receivedAt"> & { minutesAgo: number }> = [
  {
    id: "alert-priya-raman",
    person: {
      name: "Priya Raman",
      initials: "PR",
      role: "VP Operations",
      company: "Fathom",
    },
    email: "priya@fathom.io",
    kind: "interested",
    subject: "Re: Quick question about your outbound stack",
    preview:
      "This is timely — we're evaluating tools for a 20-person team. Could you share pricing?",
    message:
      "Hi Maya,\n\nThis is timely — we're evaluating tools for a 20-person team ahead of next quarter. Could you share pricing and how the agent handles LinkedIn-to-email handoff?\n\nThursday afternoon is open if a short call is easier.\n\nPriya",
    draftReply:
      "Hi Priya,\n\nGlad this landed at the right time. For a 20-person team we usually recommend the Scale plan — I can walk you through pricing and the LinkedIn-to-email handoff on a short call.\n\nDoes Thursday at 15:00 GMT work?\n\nMaya",
    minutesAgo: 12,
    status: "pending",
  },
  {
    id: "alert-daniel-okafor",
    person: {
      name: "Daniel Okafor",
      initials: "DO",
      role: "VP Sales",
      company: "Meridian",
    },
    email: "daniel@meridian.co",
    kind: "meeting",
    subject: "Re: 15 minutes next week?",
    preview: "Thursday at 2pm works. Send an invite and I'll confirm.",
    message:
      "Maya — Thursday at 2pm works. Send an invite and I'll confirm. Worth including our RevOps lead so we can cover data hygiene.\n\nDaniel",
    draftReply:
      "Hi Daniel,\n\nPerfect — I've sent a hold for Thursday at 14:00 GMT and included our solutions engineer. Looking forward to it.\n\nMaya",
    minutesAgo: 47,
    status: "pending",
  },
  {
    id: "alert-sofia-lindqvist",
    person: {
      name: "Sofia Lindqvist",
      initials: "SL",
      role: "Founder",
      company: "Nordkap",
    },
    email: "sofia@nordkap.se",
    kind: "approval",
    subject: "Re: AI SDR for Nordkap",
    preview: "How do you handle data privacy for EU leads? Scout drafted a response.",
    message:
      "Interesting approach. Before we go further: how do you handle data privacy for EU leads, and where is the data processed?\n\nWe need a clear answer before involving the team.\n\nSofia",
    draftReply:
      "Hi Sofia,\n\nGreat question. Lead data is processed in the EU (Frankfurt), with a DPA available on request. We only store what's needed for outreach, and you can delete a lead and its history at any time.\n\nHappy to send our security overview — would that help?\n\nMaya",
    minutesAgo: 104,
    status: "pending",
  },
  {
    id: "alert-marcus-webb",
    person: {
      name: "Marcus Webb",
      initials: "MW",
      role: "RevOps Lead",
      company: "Halcyon",
    },
    email: "marcus@halcyon.io",
    kind: "opt-out",
    subject: "Re: Following up on lead routing",
    preview: "Please remove me from this sequence. Not a fit right now.",
    message:
      "Please remove me from this sequence. Not a fit right now.\n\nMarcus",
    draftReply:
      "Understood, Marcus — I've removed you from the sequence. I'll leave the door open if routing becomes a priority later.\n\nMaya",
    minutesAgo: 142,
    status: "pending",
  },
]

const ACTIVITY: Array<Omit<ActivityEvent, "occurredAt"> & { minutesAgo: number }> = [
  {
    id: "activity-priya-reply",
    kind: "reply",
    category: "replies",
    title: "Priya Raman replied to Q4 outbound",
    description: "Classified as interested · Priority alert created",
    actor: "Scout",
    minutesAgo: 8,
  },
  {
    id: "activity-followups-sent",
    kind: "sent",
    category: "sending",
    title: "46 follow-ups sent",
    description: "Sequence: Q4 outbound · SaaS founders",
    actor: "Scout",
    minutesAgo: 21,
  },
  {
    id: "activity-daniel-meeting",
    kind: "reply",
    category: "replies",
    title: "Daniel Okafor requested a meeting",
    description: "Thursday, 14:00 GMT · Meridian",
    actor: "Scout",
    minutesAgo: 38,
  },
  {
    id: "activity-sequence-paused",
    kind: "pause",
    category: "agent",
    title: "Sequence paused for 3 Meridian contacts",
    description: "Meeting booked · Guardrail applied automatically",
    actor: "Scout",
    minutesAgo: 55,
  },
  {
    id: "activity-leads-imported",
    kind: "import",
    category: "agent",
    title: "42 leads imported",
    description: "SaaS founders EU · Dec 13.csv",
    actor: "Maya Chen",
    minutesAgo: 80,
  },
  {
    id: "activity-draft-ready",
    kind: "draft",
    category: "agent",
    title: "Draft ready for Sofia Lindqvist",
    description: "Waiting for approval · Nordkap",
    actor: "Scout",
    minutesAgo: 132,
  },
  {
    id: "activity-deliverability",
    kind: "deliverability",
    category: "agent",
    title: "Deliverability check passed",
    description: "3 sending domains · No blocklist issues",
    actor: "System",
    minutesAgo: 190,
  },
]

function buildAlerts(): PriorityAlert[] {
  return ALERTS.map(({ minutesAgo: minutes, ...alert }) => ({
    ...alert,
    receivedAt: minutesAgo(minutes),
  }))
}

function buildActivity(): ActivityEvent[] {
  return ACTIVITY.map(({ minutesAgo: minutes, ...event }) => ({
    ...event,
    occurredAt: minutesAgo(minutes),
  }))
}

function buildMetrics(pendingApprovals: number): DashboardMetric[] {
  return [
    {
      id: "emails-sent",
      label: "Emails sent",
      value: 1_284,
      tone: "ink",
      trend: { direction: "up", value: "12.4%", label: "vs previous 7 days" },
      sparkline: [32, 38, 35, 44, 41, 50, 47, 56, 52, 61, 58, 66],
    },
    {
      id: "replies-received",
      label: "Replies received",
      value: 186,
      tone: "ink",
      trend: { direction: "up", value: "8.1%", label: "vs previous 7 days" },
      sparkline: [12, 16, 14, 18, 17, 21, 19, 24, 22, 25, 24, 28],
    },
    {
      id: "interested-leads",
      label: "Interested leads",
      value: 47,
      tone: "sage",
      trend: { direction: "up", value: "6", label: "new this week" },
      sparkline: [3, 5, 4, 7, 6, 8, 7, 9, 8, 11, 10, 12],
    },
    {
      id: "pending-approvals",
      label: "Pending approvals",
      value: pendingApprovals,
      tone: "gold",
      trend: { direction: "flat", value: "2h", label: "oldest waiting" },
      sparkline: [1, 2, 2, 3, 2, 3, 4, 3, 4, 3, 5, 4],
    },
  ]
}

function buildSystem(): SystemStatus {
  return {
    agentName: "Scout",
    agentVersion: "2.4.1",
    state: "running",
    sendingEmail: "maya@vestralabs.com",
    sendingWindow: "09:00 – 17:30 GMT",
    dailyCap: 120,
    sentToday: 86,
    repliesHandled: 18,
    humanTakeovers: [
      {
        id: "takeover-priya-raman",
        name: "Priya Raman",
        initials: "PR",
        company: "Fathom",
        owner: "Maya Chen",
        since: minutesAgo(16),
      },
    ],
    lastUpdatedAt: minutesAgo(2),
  }
}

function buildDeliverability(): DeliverabilitySummary {
  return {
    inboxRate: 98.2,
    healthyDomains: 3,
    totalDomains: 3,
    note: "No blocklist or authentication issues in the last 7 days.",
    domains: [
      { name: "vestralabs.com", healthy: true },
      { name: "getvestra.com", healthy: true },
      { name: "hello.vestra.co", healthy: true },
    ],
  }
}

export function createDashboardSnapshot(): DashboardSnapshot {
  const alerts = buildAlerts()

  return {
    metrics: buildMetrics(alerts.filter((alert) => alert.status === "pending").length),
    alerts,
    activity: buildActivity(),
    system: buildSystem(),
    deliverability: buildDeliverability(),
    generatedAt: new Date().toISOString(),
  }
}

export function createEmptyDashboardSnapshot(): DashboardSnapshot {
  return {
    metrics: [
      {
        id: "emails-sent",
        label: "Emails sent",
        value: 0,
        tone: "ink",
        trend: { direction: "flat", value: "—", label: "No activity yet" },
        sparkline: [],
      },
      {
        id: "replies-received",
        label: "Replies received",
        value: 0,
        tone: "ink",
        trend: { direction: "flat", value: "—", label: "No activity yet" },
        sparkline: [],
      },
      {
        id: "interested-leads",
        label: "Interested leads",
        value: 0,
        tone: "sage",
        trend: { direction: "flat", value: "—", label: "No activity yet" },
        sparkline: [],
      },
      {
        id: "pending-approvals",
        label: "Pending approvals",
        value: 0,
        tone: "gold",
        trend: { direction: "flat", value: "—", label: "Queue is clear" },
        sparkline: [],
      },
    ],
    alerts: [],
    activity: [],
    system: {
      ...buildSystem(),
      state: "running",
      sentToday: 0,
      repliesHandled: 0,
      humanTakeovers: [],
      lastUpdatedAt: minutesAgo(1),
    },
    deliverability: {
      inboxRate: 0,
      healthyDomains: 0,
      totalDomains: 0,
      note: "Connect a sending domain to start measuring deliverability.",
      domains: [],
    },
    generatedAt: new Date().toISOString(),
  }
}
