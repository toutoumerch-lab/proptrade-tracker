import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../prisma";
import { AuthRequest } from "../middleware/auth.middleware";
import { signAccessToken } from "../lib/tokens";

const BCRYPT_ROUNDS = 12;

/** Fields returned to the client. Never includes `passwordHash`. */
const publicUserFields = {
  id: true,
  name: true,
  email: true,
  role: true,
  avatar: true,
  createdAt: true,
} as const;

const registerSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  email: z.string().trim().toLowerCase().email("A valid email is required"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(200, "Password must be at most 200 characters"),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("A valid email is required"),
  password: z.string().min(1, "Password is required"),
});

const updateProfileSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
});

/** Turns a Zod failure into a flat `{ field: message }` map for the client. */
function fieldErrors(error: z.ZodError): Record<string, string> {
  return Object.fromEntries(
    error.issues.map((issue) => [issue.path.join("."), issue.message]),
  );
}

export const register = async (req: Request, res: Response): Promise<void> => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ message: "Validation failed", errors: fieldErrors(parsed.error) });
    return;
  }
  const { name, email, password } = parsed.data;

  try {
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const user = await prisma.user.create({
      data: { name, email, passwordHash },
      select: publicUserFields,
    });

    res.status(201).json({ ...user, token: signAccessToken({ id: user.id, role: user.role }) });
  } catch (error) {
    // P2002 = unique constraint. Letting the database decide avoids the
    // check-then-insert race where two concurrent signups both pass the check.
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      res.status(409).json({ message: "An account with that email already exists" });
      return;
    }
    console.error("[auth] register failed", error);
    res.status(500).json({ message: "Server error during registration" });
  }
};

export const login = async (req: Request, res: Response): Promise<void> => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ message: "Validation failed", errors: fieldErrors(parsed.error) });
    return;
  }
  const { email, password } = parsed.data;

  try {
    const user = await prisma.user.findUnique({ where: { email } });

    // Compare against a dummy hash when the user is absent so that a missing
    // account and a wrong password take the same time to answer, and neither
    // the status code nor the latency reveals which emails are registered.
    const hash = user?.passwordHash ?? "$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv";
    const isMatch = await bcrypt.compare(password, hash);

    if (!user || !isMatch) {
      res.status(401).json({ message: "Invalid email or password" });
      return;
    }

    res.json({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      token: signAccessToken({ id: user.id, role: user.role }),
    });
  } catch (error) {
    console.error("[auth] login failed", error);
    res.status(500).json({ message: "Server error during login" });
  }
};

export const getProfile = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.user?.id;
  if (!userId) {
    res.status(401).json({ message: "Not authorized" });
    return;
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: publicUserFields,
    });

    if (!user) {
      res.status(404).json({ message: "User not found" });
      return;
    }
    res.json(user);
  } catch (error) {
    console.error("[auth] getProfile failed", error);
    res.status(500).json({ message: "Server error while fetching profile" });
  }
};

export const updateProfile = async (req: AuthRequest, res: Response): Promise<void> => {
  const userId = req.user?.id;
  if (!userId) {
    res.status(401).json({ message: "Not authorized" });
    return;
  }

  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ message: "Validation failed", errors: fieldErrors(parsed.error) });
    return;
  }

  try {
    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: { name: parsed.data.name },
      select: publicUserFields,
    });
    res.json(updatedUser);
  } catch (error) {
    console.error("[auth] updateProfile failed", error);
    res.status(500).json({ message: "Server error during profile update" });
  }
};
