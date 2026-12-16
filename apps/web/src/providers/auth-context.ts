import { createContext, useContext } from "react"
import type {
  AuthMembership,
  AuthTenant,
  AuthUser,
  LoginInput,
  RegisterInput,
} from "@/types/auth"

export type AuthStatus = "restoring" | "unauthenticated" | "authenticated"

export interface AuthState {
  status: AuthStatus
  user: AuthUser | null
  memberships: AuthMembership[]
  activeTenant: AuthTenant | null
  error: string | null
  notice: string | null
}

export interface AuthContextValue extends AuthState {
  login: (input: LoginInput) => Promise<void>
  register: (input: RegisterInput) => Promise<void>
  selectTenant: (tenantId: string) => Promise<void>
  logout: () => Promise<void>
  retryRestore: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error("useAuth must be used within AuthProvider.")
  return context
}
