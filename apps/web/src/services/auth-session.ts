export interface AuthSessionChange {
  accessToken: string | null
  remote: boolean
}

type AuthSessionMessage =
  | { type: "access-token"; accessToken: string }
  | { type: "logout" }

let accessToken: string | null = null
let accessTokenVersion = 0
const listeners = new Set<(change: AuthSessionChange) => void>()
const channel =
  typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("all-in-one-email-auth")
    : null

function notify(change: AuthSessionChange): void {
  for (const listener of listeners) listener(change)
}

function isSessionMessage(value: unknown): value is AuthSessionMessage {
  if (typeof value !== "object" || value === null || !("type" in value)) return false
  if (value.type === "logout") return true
  return (
    value.type === "access-token" &&
    "accessToken" in value &&
    typeof value.accessToken === "string" &&
    value.accessToken.length > 0
  )
}

channel?.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (!isSessionMessage(event.data)) return

  if (event.data.type === "access-token") {
    accessToken = event.data.accessToken
    accessTokenVersion += 1
    notify({ accessToken, remote: true })
    return
  }

  accessToken = null
  accessTokenVersion += 1
  notify({ accessToken: null, remote: true })
})

export function getAccessToken(): string | null {
  return accessToken
}

export function getAccessTokenVersion(): number {
  return accessTokenVersion
}

export function setAccessToken(token: string): void {
  accessToken = token
  accessTokenVersion += 1
  notify({ accessToken, remote: false })
  channel?.postMessage({ type: "access-token", accessToken: token } satisfies AuthSessionMessage)
}

export function clearAccessToken(): void {
  accessToken = null
  accessTokenVersion += 1
  notify({ accessToken: null, remote: false })
  channel?.postMessage({ type: "logout" } satisfies AuthSessionMessage)
}

export function subscribeAuthSession(
  listener: (change: AuthSessionChange) => void,
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
