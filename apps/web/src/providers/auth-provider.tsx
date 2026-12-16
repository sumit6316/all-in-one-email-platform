import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { ReactNode } from "react"
import {
  getCurrentUser,
  login as loginRequest,
  logout as logoutRequest,
  refreshAccessToken,
  register as registerRequest,
  selectTenant as selectTenantRequest,
} from "@/services/auth-api"
import { clearAccessToken, setAccessToken, subscribeAuthSession } from "@/services/auth-session"
import { API_MODE } from "@/services/http-client"
import { AuthContext } from "@/providers/auth-context"
import type { AuthContextValue, AuthState } from "@/providers/auth-context"
import type { LoginInput, RegisterInput } from "@/types/auth"

const initialState: AuthState = {
  status: "restoring",
  user: null,
  memberships: [],
  activeTenant: null,
  error: null,
  notice: null,
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(initialState)
  const isLoggingOut = useRef(false)
  const sessionGeneration = useRef(0)

  const restoreSession = useCallback(async (): Promise<AuthState> => {
    try {
      const accessToken = await refreshAccessToken()
      const currentUser = await getCurrentUser(accessToken)
      return {
        status: "authenticated",
        ...currentUser,
        error: null,
        notice: null,
      }
    } catch (error) {
      clearAccessToken()
      return {
        ...initialState,
        status: "unauthenticated",
        error: errorMessage(error, "Your session could not be restored. Please sign in."),
      }
    }
  }, [])

  useEffect(() => {
    if (API_MODE !== "backend") return
    let active = true
    const generation = sessionGeneration.current
    void restoreSession().then((restoredState) => {
      if (
        active &&
        sessionGeneration.current === generation &&
        !isLoggingOut.current
      ) {
        setState(restoredState)
      }
    })
    return () => {
      active = false
    }
  }, [restoreSession])

  useEffect(
    () =>
      subscribeAuthSession((change) => {
        if (!change.accessToken) {
          sessionGeneration.current += 1
          setState({
            ...initialState,
            status: "unauthenticated",
          })
          return
        }

        if (!change.remote) return
        sessionGeneration.current += 1
        if (isLoggingOut.current) return
        const generation = sessionGeneration.current
        void getCurrentUser(change.accessToken)
          .then((currentUser) => {
            if (sessionGeneration.current !== generation || isLoggingOut.current) return
            setState({
              status: "authenticated",
              ...currentUser,
              error: null,
              notice: null,
            })
          })
          .catch(() => {
            if (sessionGeneration.current !== generation || isLoggingOut.current) return
            setState({
              ...initialState,
              status: "unauthenticated",
              error: "Your session is no longer valid. Please sign in again.",
            })
          })
      }),
    [],
  )

  const login = useCallback(async (input: LoginInput) => {
    const generation = ++sessionGeneration.current
    setState((current) => ({ ...current, error: null, notice: null }))
    const session = await loginRequest(input)
    if (sessionGeneration.current !== generation || isLoggingOut.current) return
    setState({
      status: "authenticated",
      user: session.user,
      memberships: session.memberships,
      activeTenant: session.activeTenant,
      error: null,
      notice: null,
    })
  }, [])

  const register = useCallback(async (input: RegisterInput) => {
    const generation = ++sessionGeneration.current
    setState((current) => ({ ...current, error: null, notice: null }))
    const session = await registerRequest(input)
    if (sessionGeneration.current !== generation || isLoggingOut.current) return
    setState({
      status: "authenticated",
      user: session.user,
      memberships: session.memberships,
      activeTenant: session.activeTenant,
      error: null,
      notice: null,
    })
  }, [])

  const selectTenant = useCallback(async (tenantId: string) => {
    const generation = ++sessionGeneration.current
    setState((current) => ({ ...current, status: "restoring", error: null, notice: null }))
    try {
      const selection = await selectTenantRequest(tenantId)
      if (sessionGeneration.current !== generation || isLoggingOut.current) return
      setAccessToken(selection.accessToken)
      const currentUser = await getCurrentUser(selection.accessToken)
      if (sessionGeneration.current !== generation || isLoggingOut.current) return
      setState({
        status: "authenticated",
        ...currentUser,
        error: null,
        notice: null,
      })
    } catch (error) {
      if (sessionGeneration.current !== generation || isLoggingOut.current) throw error
      try {
        const accessToken = await refreshAccessToken()
        const currentUser = await getCurrentUser(accessToken)
        if (sessionGeneration.current !== generation || isLoggingOut.current) return
        setState({
          status: "authenticated",
          ...currentUser,
          error: errorMessage(error, "Tenant selection failed. Your previous workspace was restored."),
          notice: null,
        })
      } catch {
        if (sessionGeneration.current !== generation || isLoggingOut.current) return
        clearAccessToken()
        setState({
          ...initialState,
          status: "unauthenticated",
          error: "Your session could not be restored after tenant selection. Please sign in again.",
        })
      }
      throw error
    }
  }, [])

  const logout = useCallback(async () => {
    sessionGeneration.current += 1
    isLoggingOut.current = true
    setState({
      ...initialState,
      status: "unauthenticated",
    })

    try {
      await logoutRequest()
    } catch {
      setState({
        ...initialState,
        status: "unauthenticated",
        notice: "You were signed out on this device, but the server could not confirm session revocation.",
      })
    } finally {
      clearAccessToken()
      isLoggingOut.current = false
    }
  }, [])

  const retryRestore = useCallback(async () => {
    const generation = ++sessionGeneration.current
    setState((current) => ({ ...current, status: "restoring", error: null }))
    const restoredState = await restoreSession()
    if (sessionGeneration.current === generation && !isLoggingOut.current) {
      setState(restoredState)
    }
  }, [restoreSession])

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      login,
      register,
      selectTenant,
      logout,
      retryRestore,
    }),
    [login, logout, register, retryRestore, selectTenant, state],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
