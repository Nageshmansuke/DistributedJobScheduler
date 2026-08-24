import { prisma } from "../config/prisma.js";

export type NewUser = {
  email: string;
  passwordHash: string;
  name: string;
};

export const userRepository = {
  findByEmail(email: string) {
    return prisma.user.findUnique({ where: { email } });
  },

  findById(id: string) {
    return prisma.user.findUnique({ where: { id } });
  },

  create(data: NewUser) {
    return prisma.user.create({ data });
  },

  deleteByEmails(emails: string[]) {
    return prisma.user.deleteMany({ where: { email: { in: emails } } });
  },
};
