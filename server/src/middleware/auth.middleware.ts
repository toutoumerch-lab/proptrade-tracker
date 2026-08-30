import { Request, Response, NextFunction } from "express";
import { verifyAccessToken } from "../lib/tokens";

// Extend Express Request object to include the authenticated user
export interface AuthRequest extends Request {
  user?: {
    id: string;
    role: string;
  };
}

/** Rejects the request unless it carries a valid `Authorization: Bearer <token>`. */
export const protect = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ message: "Not authorized, no token provided" });
    return;
  }

  try {
    req.user = verifyAccessToken(authHeader.slice("Bearer ".length));
    next();
  } catch {
    res.status(401).json({ message: "Not authorized, invalid or expired token" });
  }
};

/** Rejects the request unless the authenticated user holds one of `roles`. */
export const requireRole = (...roles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ message: "Not authorized" });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ message: "Insufficient permissions" });
      return;
    }
    next();
  };
};
