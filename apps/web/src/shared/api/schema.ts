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
}

export interface ApiEndpoints {
  '/api/v1/auth/login': {
    post: {
      params: Api.AuthControllerLogin.RequestParams;
      query: Api.AuthControllerLogin.RequestQuery;
      body: Api.AuthControllerLogin.RequestBody;
      response: Api.AuthControllerLogin.ResponseBody;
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
