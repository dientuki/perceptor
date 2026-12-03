import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { resolveAdminUsername } from '../../src/shared-login/admin-username';

export async function seedUsers(prisma: PrismaClient) {
  console.log('Seeding users...');

  // Spec 134, REQ-1 REQ-2
  const adminCount = await prisma.user.count({ where: { isAdmin: true } });
  if (adminCount > 0) {
    return;
  }

  const username = resolveAdminUsername();

  // Spec 134, REQ-3 NFR-3
  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) {
    console.warn(
      `No administrator exists, but the username "${username}" belongs to a non-admin user. ` +
        'It was not promoted and no administrator was created; restore an administrator by hand.',
    );
    return;
  }

  const password = process.env.ADMIN_PASSWORD || randomBytes(32).toString('hex');
  const hashedPassword = await bcrypt.hash(password, 10);

  await prisma.user.create({
    data: {
      username,
      name: 'Admin',
      password: hashedPassword,
      isAdmin: true,
    },
  });
}
