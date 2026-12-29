export class AuthenticationError extends Error { readonly status = 401; }
export class RateLimitedError extends Error { readonly status = 429; }
export class AuthorizationError extends Error { readonly status = 403; }
export class AuthValidationError extends Error { readonly status = 400; }
