import { clearAccessToken, getAccessToken, getAccessTokenVersion, setAccessToken } from "@/services/auth-session"
import { API_MODE, requestAuthenticatedJson, requestJson } from "@/services/http-client"
import type {
  AuthMembership,
  AuthRefreshResponse,
  AuthSessionResponse,
  AuthTenant,
  AuthUser,
  CurrentUserResponse,
  LoginInput,
  RegisterInput,
  TenantSelectionResponse,
} from "@/types/auth"
import type { ApiError } from "@/services/http-client"

const csrfCookieName =
  import.meta.env.VITE_AUTH_CSRF_COOKIE_NAME?.trim() || "aio_csrf"
const refreshLockName = "all-in-one-email-auth-refresh"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isAuthUser(value: unknown): value is AuthUser {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.email === "string"
  )
}

function isAuthTenant(value: unknown): value is AuthTenant {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.slug === "string"
  )
}

function isAuthMembership(value: unknown): value is AuthMembership {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    isAuthTenant(value.tenant) &&
    isRecord(value.role) &&
    typeof value.role.name === "string" &&
    typeof value.role.systemRole === "boolean"
  )
}

function parseAuthSession(value: unknown): AuthSessionResponse {
  if (
    !isRecord(value) ||
    typeof value.accessToken !== "string" ||
    typeof value.csrfToken !== "string" ||
    !isAuthUser(value.user) ||
    !Array.isArray(value.memberships) ||
    !value.memberships.every(isAuthMembership) ||
    !(value.activeTenant === null || isAuthTenant(value.activeTenant))
  ) {
    throw new Error("The authentication service returned an unexpected response.")
  }

  return {
    accessToken: value.accessToken,
    csrfToken: value.csrfToken,
    user: value.user,
    memberships: value.memberships,
    activeTenant: value.activeTenant,
  }
}

function parseRefreshResponse(value: unknown): AuthRefreshResponse {
  if (
    !isRecord(value) ||
    typeof value.accessToken !== "string" ||
    typeof value.csrfToken !== "string" ||
    !(value.activeTenant === null || isAuthTenant(value.activeTenant))
  ) {
    throw new Error("The authentication service returned an unexpected refresh response.")
  }

  return {
    accessToken: value.accessToken,
    csrfToken: value.csrfToken,
    activeTenant: value.activeTenant,
  }
}

function parseCurrentUser(value: unknown): CurrentUserResponse {
  if (
    !isRecord(value) ||
    !isAuthUser(value.user) ||
    !Array.isArray(value.memberships) ||
    !value.memberships.every(isAuthMembership) ||
    !(value.activeTenant === null || isAuthTenant(value.activeTenant))
  ) {
    throw new Error("The authentication service returned an unexpected user response.")
  }

  return {
    user: value.user,
    memberships: value.memberships,
    activeTenant: value.activeTenant,
  }
}

function parseTenantSelection(value: unknown): TenantSelectionResponse {
  if (
    !isRecord(value) ||
    typeof value.accessToken !== "string" ||
    !isAuthTenant(value.tenant)
  ) {
    throw new Error("The authentication service returned an unexpected tenant response.")
  }

  return { accessToken: value.accessToken, tenant: value.tenant }
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null
  const prefix = `${name}=`
  const cookie = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))

  if (!cookie) return null
  try {
    return decodeURIComponent(cookie.slice(prefix.length))
  } catch {
    return null
  }
}

function assertCsrfCookieMatches(responseToken: string): void {
  if (readCookie(csrfCookieName) !== responseToken) {
    throw new Error(
      "The CSRF cookie is unavailable or does not match. Check the frontend cookie-name and site configuration.",
    )
  }
}

function withRefreshLock<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof navigator === "undefined" || !navigator.locks) {
    const error = new Error(
      "This browser does not support safe cross-tab session refresh. Use a current browser.",
    ) as ApiError
    error.status = 503
    return Promise.reject(error)
  }

  return navigator.locks.request(refreshLockName, { mode: "exclusive" }, operation)
}

export async function login(input: LoginInput): Promise<AuthSessionResponse> {
  const response = parseAuthSession(
    await requestJson<unknown>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  )
  assertCsrfCookieMatches(response.csrfToken)
  setAccessToken(response.accessToken)
  return response
}

export async function register(input: RegisterInput): Promise<AuthSessionResponse> {
  const response = parseAuthSession(
    await requestJson<unknown>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  )
  assertCsrfCookieMatches(response.csrfToken)
  setAccessToken(response.accessToken)
  return response
}

export async function refreshAccessToken(): Promise<string> {
  if (API_MODE !== "backend") {
    throw new Error("Authentication is only available in backend mode.")
  }

  if (refreshPromise) return refreshPromise
  const versionAtRequest = getAccessTokenVersion()
  const pending = withRefreshLock(async () => {
    const currentToken = getAccessToken()
    if (currentToken && getAccessTokenVersion() > versionAtRequest) {
      return currentToken
    }

    const csrfToken = readCookie(csrfCookieName)
    if (!csrfToken) {
      const error = new Error("The CSRF cookie is missing. Please sign in again.") as ApiError
      error.status = 403
      throw error
    }

    const response = parseRefreshResponse(
      await requestJson<unknown>("/api/auth/refresh", {
        method: "POST",
        headers: { "X-CSRF-Token": csrfToken },
      }),
    )
    assertCsrfCookieMatches(response.csrfToken)
    setAccessToken(response.accessToken)
    return response.accessToken
  })
    .catch((error: unknown) => {
      clearAccessToken()
      throw error
    })
  refreshPromise = pending
  void pending.then(
    () => {
      if (refreshPromise === pending) refreshPromise = null
    },
    () => {
      if (refreshPromise === pending) refreshPromise = null
    },
  )
  return pending
}

let refreshPromise: Promise<string> | null = null

export async function getCurrentUser(accessToken = getAccessToken()): Promise<CurrentUserResponse> {
  if (!accessToken) {
    const error = new Error("Authentication required.") as ApiError
    error.status = 401
    throw error
  }

  return parseCurrentUser(
    await requestAuthenticatedJson(
      "/api/auth/me",
      {},
      refreshAccessToken,
      { accessToken },
    ),
  )
}

export async function getTenantMemberships(
  accessToken = getAccessToken(),
): Promise<AuthMembership[]> {
  if (!accessToken) {
    const error = new Error("Authentication required.") as ApiError
    error.status = 401
    throw error
  }

  const response = await requestAuthenticatedJson<unknown>(
    "/api/auth/tenants",
    {},
    refreshAccessToken,
    { accessToken },
  )
  if (!isRecord(response) || !Array.isArray(response.tenants)) {
    throw new Error("The authentication service returned an unexpected tenant list.")
  }

  const memberships: AuthMembership[] = []
  for (const tenant of response.tenants as unknown[]) {
    if (!isAuthMembership(tenant)) {
      throw new Error("The authentication service returned an unexpected tenant list.")
    }
    memberships.push(tenant)
  }
  return memberships
}

export async function selectTenant(tenantId: string): Promise<TenantSelectionResponse> {
  const accessToken = getAccessToken()
  if (!accessToken) {
    const error = new Error("Authentication required.") as ApiError
    error.status = 401
    throw error
  }

  const response = parseTenantSelection(
    await requestAuthenticatedJson(
      "/api/auth/tenant/select",
      {
        method: "POST",
        body: JSON.stringify({ tenantId }),
      },
      refreshAccessToken,
      { accessToken },
    ),
  )
  return response
}

export async function logout(): Promise<void> {
  const sendLogout = async () => {
    const csrfToken = readCookie(csrfCookieName)
    await requestJson<void>("/api/auth/logout", {
      method: "POST",
      ...(csrfToken ? { headers: { "X-CSRF-Token": csrfToken } } : {}),
    })
  }

  if (typeof navigator !== "undefined" && navigator.locks) {
    await withRefreshLock(sendLogout)
    return
  }
  await sendLogout()
}
