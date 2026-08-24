import { randomBytes } from "node:crypto";

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug.length > 0 ? slug : "item";
}

export function uniqueSlug(base: string): string {
  return `${slugify(base)}-${randomBytes(3).toString("hex")}`;
}
