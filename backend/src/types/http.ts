export type AuthUser = {
  id: string;
  email: string;
};

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      user?: AuthUser;
      validatedQuery?: unknown;
    }
  }
}

export {};
