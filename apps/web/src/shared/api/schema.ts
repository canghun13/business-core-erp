// 자동 생성 파일. 직접 고치지 않는다. 저장소 루트에서 `npm run api:types`로 다시 만든다.

export interface ProblemFieldError {
  field: string;
  code: string;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  traceId: string;
  errors: ProblemFieldError[];
}

export interface LoginRequest {
  /**
   * @format email
   * @maxLength 254
   */
  email: string;
  /**
   * @format password
   * @maxLength 128
   */
  password: string;
}

export interface SessionUser {
  /** @format uuid */
  id: string;
  displayName: string;
  kind: "NORMAL" | "DEMO";
}

export interface SessionMembership {
  /** @format uuid */
  tenantId: string;
  tenantName: string;
}

export interface SessionResponse {
  accessToken: string;
  expiresIn: number;
  user: SessionUser;
  /** @format uuid */
  tenantId: string | null;
  memberships: SessionMembership[];
}

export interface RefreshRequest {
  /** @format uuid */
  tenantId?: string;
}

export interface CurrentTenant {
  /** @format uuid */
  id: string;
  name: string;
}

export interface AccessibleCompany {
  /** @format uuid */
  id: string;
  code: string;
  name: string;
}

export interface CompanyPermissions {
  /** @format uuid */
  companyId: string;
  permissions: string[];
}

export interface Permissions {
  tenant: string[];
  companies: CompanyPermissions[];
}

export interface MeResponse {
  user: SessionUser;
  tenant: CurrentTenant | null;
  companies: AccessibleCompany[];
  permissions: Permissions;
}

export interface InvitationTokenRequest {
  /**
   * @minLength 43
   * @maxLength 43
   */
  token: string;
}

export interface InvitationResponse {
  tenantName: string;
  email: string;
  accountExists: boolean;
}

export interface AcceptInvitationRequest {
  /**
   * @minLength 43
   * @maxLength 43
   */
  token: string;
  /**
   * @format password
   * @maxLength 128
   */
  password: string;
  /** @maxLength 100 */
  displayName?: string;
}

export interface CompleteResetRequest {
  /**
   * @minLength 43
   * @maxLength 43
   */
  token: string;
  /**
   * @format password
   * @maxLength 128
   */
  newPassword: string;
}

export interface ChangePasswordRequest {
  /**
   * @format password
   * @maxLength 128
   */
  currentPassword: string;
  /**
   * @format password
   * @maxLength 128
   */
  newPassword: string;
}

export interface ResetLinkResponse {
  path: string;
  /** @format date-time */
  expiresAt: string;
}

export namespace Health {
  /**
   * No description
   * @tags health
   * @name HealthControllerLive
   * @request GET:/health/live
   */
  export namespace HealthControllerLive {
    export type RequestParams = {};
    export type RequestQuery = {};
    export type RequestBody = never;
    export type RequestHeaders = {};
    export type ResponseBody = {
      status: "ok";
    };
  }

  /**
   * No description
   * @tags health
   * @name HealthControllerReady
   * @request GET:/health/ready
   */
  export namespace HealthControllerReady {
    export type RequestParams = {};
    export type RequestQuery = {};
    export type RequestBody = never;
    export type RequestHeaders = {};
    export type ResponseBody = {
      status: "ok";
    };
  }
}

export namespace Api {
  /**
   * No description
   * @tags auth
   * @name AuthControllerLogin
   * @request POST:/api/v1/auth/login
   */
  export namespace AuthControllerLogin {
    export type RequestParams = {};
    export type RequestQuery = {};
    export type RequestBody = LoginRequest;
    export type RequestHeaders = {};
    export type ResponseBody = SessionResponse;
  }

  /**
   * No description
   * @tags auth
   * @name AuthControllerRefresh
   * @request POST:/api/v1/auth/refresh
   */
  export namespace AuthControllerRefresh {
    export type RequestParams = {};
    export type RequestQuery = {};
    export type RequestBody = RefreshRequest;
    export type RequestHeaders = {};
    export type ResponseBody = SessionResponse;
  }

  /**
   * No description
   * @tags auth
   * @name AuthControllerLogout
   * @request POST:/api/v1/auth/logout
   */
  export namespace AuthControllerLogout {
    export type RequestParams = {};
    export type RequestQuery = {};
    export type RequestBody = never;
    export type RequestHeaders = {};
    export type ResponseBody = void;
  }

  /**
   * No description
   * @tags auth
   * @name AuthControllerMe
   * @request GET:/api/v1/auth/me
   */
  export namespace AuthControllerMe {
    export type RequestParams = {};
    export type RequestQuery = {};
    export type RequestBody = never;
    export type RequestHeaders = {};
    export type ResponseBody = MeResponse;
  }

  /**
   * No description
   * @tags auth
   * @name AccountControllerInspect
   * @request POST:/api/v1/auth/invitations/inspect
   */
  export namespace AccountControllerInspect {
    export type RequestParams = {};
    export type RequestQuery = {};
    export type RequestBody = InvitationTokenRequest;
    export type RequestHeaders = {};
    export type ResponseBody = InvitationResponse;
  }

  /**
   * No description
   * @tags auth
   * @name AccountControllerAccept
   * @request POST:/api/v1/auth/invitations/accept
   */
  export namespace AccountControllerAccept {
    export type RequestParams = {};
    export type RequestQuery = {};
    export type RequestBody = AcceptInvitationRequest;
    export type RequestHeaders = {};
    export type ResponseBody = void;
  }

  /**
   * No description
   * @tags auth
   * @name AccountControllerComplete
   * @request POST:/api/v1/auth/password-reset/complete
   */
  export namespace AccountControllerComplete {
    export type RequestParams = {};
    export type RequestQuery = {};
    export type RequestBody = CompleteResetRequest;
    export type RequestHeaders = {};
    export type ResponseBody = void;
  }

  /**
   * No description
   * @tags auth
   * @name AccountControllerChange
   * @request POST:/api/v1/auth/password/change
   */
  export namespace AccountControllerChange {
    export type RequestParams = {};
    export type RequestQuery = {};
    export type RequestBody = ChangePasswordRequest;
    export type RequestHeaders = {};
    export type ResponseBody = void;
  }

  /**
   * No description
   * @tags tenant
   * @name MemberControllerIssue
   * @request POST:/api/v1/tenant/members/{id}/password-reset
   */
  export namespace MemberControllerIssue {
    export type RequestParams = {
      id: string;
    };
    export type RequestQuery = {};
    export type RequestBody = never;
    export type RequestHeaders = {};
    export type ResponseBody = ResetLinkResponse;
  }

  /**
   * No description
   * @tags tenant
   * @name MemberControllerRevoke
   * @request POST:/api/v1/tenant/members/{id}/password-reset/revoke
   */
  export namespace MemberControllerRevoke {
    export type RequestParams = {
      id: string;
    };
    export type RequestQuery = {};
    export type RequestBody = never;
    export type RequestHeaders = {};
    export type ResponseBody = void;
  }
}

export interface ApiEndpoints {
  '/api/v1/auth/invitations/accept': {
    post: {
      params: Api.AccountControllerAccept.RequestParams;
      query: Api.AccountControllerAccept.RequestQuery;
      body: Api.AccountControllerAccept.RequestBody;
      response: Api.AccountControllerAccept.ResponseBody;
    };
  };
  '/api/v1/auth/invitations/inspect': {
    post: {
      params: Api.AccountControllerInspect.RequestParams;
      query: Api.AccountControllerInspect.RequestQuery;
      body: Api.AccountControllerInspect.RequestBody;
      response: Api.AccountControllerInspect.ResponseBody;
    };
  };
  '/api/v1/auth/login': {
    post: {
      params: Api.AuthControllerLogin.RequestParams;
      query: Api.AuthControllerLogin.RequestQuery;
      body: Api.AuthControllerLogin.RequestBody;
      response: Api.AuthControllerLogin.ResponseBody;
    };
  };
  '/api/v1/auth/logout': {
    post: {
      params: Api.AuthControllerLogout.RequestParams;
      query: Api.AuthControllerLogout.RequestQuery;
      body: Api.AuthControllerLogout.RequestBody;
      response: Api.AuthControllerLogout.ResponseBody;
    };
  };
  '/api/v1/auth/me': {
    get: {
      params: Api.AuthControllerMe.RequestParams;
      query: Api.AuthControllerMe.RequestQuery;
      body: Api.AuthControllerMe.RequestBody;
      response: Api.AuthControllerMe.ResponseBody;
    };
  };
  '/api/v1/auth/password-reset/complete': {
    post: {
      params: Api.AccountControllerComplete.RequestParams;
      query: Api.AccountControllerComplete.RequestQuery;
      body: Api.AccountControllerComplete.RequestBody;
      response: Api.AccountControllerComplete.ResponseBody;
    };
  };
  '/api/v1/auth/password/change': {
    post: {
      params: Api.AccountControllerChange.RequestParams;
      query: Api.AccountControllerChange.RequestQuery;
      body: Api.AccountControllerChange.RequestBody;
      response: Api.AccountControllerChange.ResponseBody;
    };
  };
  '/api/v1/auth/refresh': {
    post: {
      params: Api.AuthControllerRefresh.RequestParams;
      query: Api.AuthControllerRefresh.RequestQuery;
      body: Api.AuthControllerRefresh.RequestBody;
      response: Api.AuthControllerRefresh.ResponseBody;
    };
  };
  '/api/v1/tenant/members/{id}/password-reset': {
    post: {
      params: Api.MemberControllerIssue.RequestParams;
      query: Api.MemberControllerIssue.RequestQuery;
      body: Api.MemberControllerIssue.RequestBody;
      response: Api.MemberControllerIssue.ResponseBody;
    };
  };
  '/api/v1/tenant/members/{id}/password-reset/revoke': {
    post: {
      params: Api.MemberControllerRevoke.RequestParams;
      query: Api.MemberControllerRevoke.RequestQuery;
      body: Api.MemberControllerRevoke.RequestBody;
      response: Api.MemberControllerRevoke.ResponseBody;
    };
  };
  '/health/live': {
    get: {
      params: Health.HealthControllerLive.RequestParams;
      query: Health.HealthControllerLive.RequestQuery;
      body: Health.HealthControllerLive.RequestBody;
      response: Health.HealthControllerLive.ResponseBody;
    };
  };
  '/health/ready': {
    get: {
      params: Health.HealthControllerReady.RequestParams;
      query: Health.HealthControllerReady.RequestQuery;
      body: Health.HealthControllerReady.RequestBody;
      response: Health.HealthControllerReady.ResponseBody;
    };
  };
}
