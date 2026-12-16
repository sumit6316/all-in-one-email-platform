export interface AuthUser {
  id: string
  name: string
  email: string
}

export interface AuthTenant {
  id: string
  name: string
  slug: string
}

export interface AuthMembership {
  id: string
  tenant: AuthTenant
  role: {
    name: string
    systemRole: boolean
  }
}

export interface AuthSessionResponse {
  accessToken: string
  csrfToken: string
  user: AuthUser
  memberships: AuthMembership[]
  activeTenant: AuthTenant | null
}

export interface AuthRefreshResponse {
  accessToken: string
  csrfToken: string
  activeTenant: AuthTenant | null
}

export interface CurrentUserResponse {
  user: AuthUser
  memberships: AuthMembership[]
  activeTenant: AuthTenant | null
}

export interface TenantListResponse {
  tenants: AuthMembership[]
}

export interface TenantSelectionResponse {
  accessToken: string
  tenant: AuthTenant
}

export interface LoginInput {
  email: string
  password: string
}

export interface RegisterInput extends LoginInput {
  name: string
  tenantName: string
}
