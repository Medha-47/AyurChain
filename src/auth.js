import jwt from "jsonwebtoken";
import crypto from "crypto";

const SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString("hex");

export const signToken = (u) =>
  jwt.sign({ id: u.id, role: u.role, name: u.name }, SECRET, { expiresIn: "8h" });

export function requireRoles(...roles) {
  return (req, res, next) => {
    try {
      const token = (req.headers.authorization || "").replace("Bearer ", "").trim();
      const user = jwt.verify(token, SECRET);
      if (roles.length && !roles.includes(user.role) && user.role !== "admin") {
        return res.status(403).json({ error: "Your role cannot do this" });
      }
      req.user = user;
      next();
    } catch {
      res.status(401).json({ error: "Login required" });
    }
  };
}