import { HttpError } from "../../errors/http-error.ts";
import type {
  LeadDto,
  LeadListQuery,
  LeadRecord,
} from "./lead.types.ts";
import type { LeadRepository } from "./lead.repository.ts";
import type {
  CreateLeadInput,
  UpdateLeadInput,
} from "./lead.validation.ts";

export function toLeadDto(lead: LeadRecord): LeadDto {
  return {
    id: lead.id,
    name: lead.name,
    email: lead.emailNormalized,
    company: lead.company,
    ...(lead.role ? { role: lead.role } : {}),
    status: lead.status,
    lastActivityAt: lead.lastActivityAt.toISOString(),
    ...(lead.source ? { source: lead.source } : {}),
  };
}

export class LeadService {
  private readonly repository: LeadRepository;

  constructor(repository: LeadRepository) {
    this.repository = repository;
  }

  async list(tenantId: string, query: LeadListQuery) {
    const result = await this.repository.list(tenantId, query);
    return {
      leads: result.leads.map(toLeadDto),
      pagination: {
        page: query.page,
        limit: query.limit,
        total: result.total,
        totalPages: Math.ceil(result.total / query.limit),
      },
    };
  }

  async getById(tenantId: string, leadId: string): Promise<LeadDto> {
    const lead = await this.repository.getById(tenantId, leadId);
    if (!lead) throw new HttpError(404, "Lead not found.");
    return toLeadDto(lead);
  }

  async create(tenantId: string, input: CreateLeadInput): Promise<LeadDto> {
    const result = await this.repository.create(tenantId, input);
    if (result.kind === "duplicate") {
      throw new HttpError(409, "A lead with this email already exists.");
    }
    if (result.kind === "conflict") {
      throw new HttpError(409, "Lead creation conflicted with another update. Retry the request.");
    }
    return toLeadDto(result.lead);
  }

  async update(
    tenantId: string,
    leadId: string,
    input: UpdateLeadInput,
  ): Promise<LeadDto> {
    const result = await this.repository.update(tenantId, leadId, input);
    if (result.kind === "notFound") throw new HttpError(404, "Lead not found.");
    if (result.kind === "duplicate") {
      throw new HttpError(409, "A lead with this email already exists.");
    }
    if (result.kind === "conflict") {
      throw new HttpError(409, "Lead update conflicted with another update. Retry the request.");
    }
    return toLeadDto(result.lead);
  }

  async softDelete(tenantId: string, leadId: string): Promise<void> {
    const deleted = await this.repository.softDelete(tenantId, leadId, new Date());
    if (!deleted) throw new HttpError(404, "Lead not found.");
  }
}
