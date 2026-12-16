import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { HttpError } from "../../errors/http-error.ts";
import { KnowledgeApprovalService } from "./approval-workflow.service.ts";
import { DOCUMENT_MIME_TYPES } from "./document-extraction.service.ts";
import { KnowledgeBaseService } from "./knowledge-base.service.ts";
import { KnowledgeRetrievalService } from "./retrieval.service.ts";
import {
  createFaqSchema,
  createKnowledgeSchema,
  createWebsiteSchema,
  documentSourceQuerySchema,
  knowledgeEntryIdSchema,
  knowledgeListQuerySchema,
  knowledgeRejectionSchema,
  knowledgeRetrievalSchema,
  updateKnowledgeSchema,
  websiteIngestionSchema,
} from "./knowledge-base.validation.ts";
import type { KnowledgeBaseContext } from "./knowledge-base.types.ts";

function parseOrThrow<T extends z.ZodType>(
  schema: T,
  value: unknown,
  message: string,
): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, message);
  return parsed.data;
}

function getContext(request: Request): KnowledgeBaseContext {
  const auth = request.authContext;
  const tenant = request.tenantContext;
  if (!auth) throw new HttpError(401, "Authentication required.");
  if (!tenant) throw new HttpError(403, "Select an active tenant.");
  return {
    tenantId: tenant.tenantId,
    membershipId: tenant.membershipId,
    userId: auth.userId,
  };
}

function getEntryId(request: Request): string {
  return parseOrThrow(
    knowledgeEntryIdSchema,
    request.params.entryId,
    "Invalid knowledge source ID.",
  );
}

function getUploadedFile(request: Request): { buffer: Buffer; mimeType: string } {
  const mimeType = request.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  const supportedMimeTypes = new Set<string>(Object.values(DOCUMENT_MIME_TYPES));
  if (!mimeType || !supportedMimeTypes.has(mimeType)) {
    throw new HttpError(415, "Only PDF, DOCX, and plain-text documents are supported.");
  }
  if (!Buffer.isBuffer(request.body)) {
    throw new HttpError(400, "Provide the document as the raw request body.");
  }
  return { buffer: request.body, mimeType };
}

export class KnowledgeBaseController {
  private readonly knowledgeBaseService: KnowledgeBaseService;
  private readonly approvalService: KnowledgeApprovalService;
  private readonly retrievalService: KnowledgeRetrievalService;

  constructor(
    knowledgeBaseService: KnowledgeBaseService,
    approvalService: KnowledgeApprovalService,
    retrievalService: KnowledgeRetrievalService,
  ) {
    this.knowledgeBaseService = knowledgeBaseService;
    this.approvalService = approvalService;
    this.retrievalService = retrievalService;
  }

  readonly list = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query = parseOrThrow(
        knowledgeListQuerySchema,
        request.query,
        "Invalid knowledge source query.",
      );
      const result = await this.knowledgeBaseService.list(getContext(request).tenantId, query);
      response.status(200).json({ sources: result.items, pagination: result.pagination });
    } catch (error) {
      next(error);
    }
  };

  readonly getById = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const context = getContext(request);
      const source = await this.knowledgeBaseService.getById(
        context.tenantId,
        getEntryId(request),
      );
      response.status(200).json({ source });
    } catch (error) {
      next(error);
    }
  };

  readonly create = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const input = parseOrThrow(createKnowledgeSchema, request.body, "Invalid knowledge source.");
      const result = await this.knowledgeBaseService.create(getContext(request), input);
      response.status(result.duplicate ? 200 : 201).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly createFaq = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const input = parseOrThrow(createFaqSchema, request.body, "Invalid FAQ.");
      const result = await this.knowledgeBaseService.createFaq(getContext(request), input);
      response.status(result.duplicate ? 200 : 201).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly createWebsite = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const input = parseOrThrow(
        createWebsiteSchema,
        request.body,
        "Invalid website source.",
      );
      const result = await this.knowledgeBaseService.createWebsite(
        getContext(request),
        input,
      );
      response.status(result.duplicate ? 200 : 201).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly createDocument = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const input = parseOrThrow(
        documentSourceQuerySchema,
        request.query,
        "Document title and category are required.",
      );
      const file = getUploadedFile(request);
      const result = await this.knowledgeBaseService.createDocument(
        getContext(request),
        input.title,
        input.category,
        file.buffer,
        file.mimeType,
      );
      response.status(result.duplicate ? 200 : 201).json(result);
    } catch (error) {
      next(error);
    }
  };

  readonly ingestDocument = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const file = getUploadedFile(request);
      const source = await this.knowledgeBaseService.reviseDocument(
        getContext(request),
        getEntryId(request),
        file.buffer,
        file.mimeType,
      );
      response.status(200).json({ source });
    } catch (error) {
      next(error);
    }
  };

  readonly ingestWebsite = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const input = parseOrThrow(
        websiteIngestionSchema,
        request.body,
        "Invalid website content.",
      );
      const source = await this.knowledgeBaseService.ingestWebsite(
        getContext(request),
        getEntryId(request),
        input,
      );
      response.status(200).json({ source });
    } catch (error) {
      next(error);
    }
  };

  readonly update = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const input = parseOrThrow(
        updateKnowledgeSchema,
        request.body,
        "Invalid knowledge source update.",
      );
      const source = await this.knowledgeBaseService.update(
        getContext(request),
        getEntryId(request),
        input,
      );
      response.status(200).json({ source });
    } catch (error) {
      next(error);
    }
  };

  readonly archive = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      await this.knowledgeBaseService.archive(getContext(request), getEntryId(request));
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  };

  readonly submit = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const source = await this.approvalService.submit(getContext(request), getEntryId(request));
      response.status(200).json({ source });
    } catch (error) {
      next(error);
    }
  };

  readonly approve = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const source = await this.approvalService.approve(getContext(request), getEntryId(request));
      response.status(200).json({ source });
    } catch (error) {
      next(error);
    }
  };

  readonly reject = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      parseOrThrow(knowledgeRejectionSchema, request.body ?? {}, "Invalid rejection request.");
      const source = await this.approvalService.reject(
        getContext(request),
        getEntryId(request),
      );
      response.status(200).json({ source });
    } catch (error) {
      next(error);
    }
  };

  readonly reindex = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const source = await this.knowledgeBaseService.reindex(
        getContext(request),
        getEntryId(request),
      );
      response.status(200).json({ source });
    } catch (error) {
      next(error);
    }
  };

  readonly retrieve = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const input = parseOrThrow(
        knowledgeRetrievalSchema,
        request.body,
        "Invalid knowledge retrieval query.",
      );
      const result = await this.retrievalService.retrieve(
        getContext(request).tenantId,
        input.query,
        input.limit,
        input.minimumSimilarity,
      );
      response.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };
}
