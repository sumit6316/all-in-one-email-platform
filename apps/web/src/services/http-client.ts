import type { ApiEnvelope } from "@/types/relay"
import { getAccessToken } from "@/services/auth-session"

export type ApiMode = "mock" | "backend"

export interface ApiError extends Error {
  status?: number
  details?: unknown
}

const RAW_BASE_URL = (import.meta.env.VITE_API_URL ?? "").trim().replace(/\/$/, "")
export const API_BASE_URL = RAW_BASE_URL
export const API_MODE: ApiMode = API_BASE_URL ? "backend" : "mock"
export const DEFAULT_TIMEOUT_MS = 12_000

function toApiError(error: unknown, fallback = "Request failed."): ApiError {
  if (error && typeof error === "object" && "message" in error) {
    const err = error as { message?: unknown; status?: unknown; details?: unknown }
    const apiError = new Error(
      typeof err.message === "string" && err.message ? err.message : fallback,
    ) as ApiError
    if (typeof err.status === "number") apiError.status = err.status
    apiError.details = err.details
    return apiError
  }

  return new Error(fallback) as ApiError
}

async function parseResponse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T

  const contentType = response.headers.get("content-type") ?? ""
  const isJson = contentType.includes("application/json")
  const payload = isJson ? ((await response.json()) as unknown) : await response.text()

  if (!response.ok) {
    const message =
      typeof payload === "object" && payload && "message" in payload && typeof payload.message === "string"
        ? payload.message
        : typeof payload === "object" && payload && "error" in payload && typeof payload.error === "string"
          ? payload.error
          : `Request failed (${response.status}).`
    const error = new Error(message) as ApiError
    error.status = response.status
    error.details = payload
    throw error
  }

  if (payload && typeof payload === "object" && "data" in payload) {
    const envelope = payload as ApiEnvelope<T>
    if (envelope.data !== undefined) return envelope.data
  }

  return payload as T
}

export async function requestJson<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  if (!API_BASE_URL) {
    throw new Error("Backend mode is not configured (VITE_API_URL is empty).")
  }

  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs)
  const headers = new Headers(init.headers)
  if (!headers.has("Content-Type") && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json")
  }

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      credentials: "include",
      headers,
      signal: controller.signal,
    })

    return await parseResponse<T>(response)
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      const timeoutError = new Error("The request timed out. Please try again.") as ApiError
      timeoutError.status = 408
      throw timeoutError
    }

    throw toApiError(error)
  } finally {
    window.clearTimeout(timeout)
  }
}

export async function refreshAfterUnauthorized(
  tokenUsed: string,
  refreshAccessToken: () => Promise<string>,
): Promise<string> {
  const latestToken = getAccessToken()
  return latestToken && latestToken !== tokenUsed
    ? latestToken
    : refreshAccessToken()
}

export async function requestAuthenticatedJson<T>(
  path: string,
  init: RequestInit,
  refreshAccessToken: () => Promise<string>,
  options: { accessToken?: string | null; timeoutMs?: number } = {},
): Promise<T> {
  const tokenUsed =
    options.accessToken === undefined ? getAccessToken() : options.accessToken
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const send = (token: string | null) => {
    const headers = new Headers(init.headers)
    if (token) headers.set("Authorization", `Bearer ${token}`)
    return requestJson<T>(path, { ...init, headers }, timeoutMs)
  }

  try {
    return await send(tokenUsed)
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !("status" in error) ||
      error.status !== 401 ||
      !tokenUsed ||
      API_MODE !== "backend"
    ) {
      throw error
    }

    return send(await refreshAfterUnauthorized(tokenUsed, refreshAccessToken))
  }
}
