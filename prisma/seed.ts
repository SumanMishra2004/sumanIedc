
import 'dotenv/config';

import prisma from '@/lib/prisma';
import { UserRole } from '@prisma/client';

async function seedSpecialUsers() {
  const specialUsers = [
    {
      email: 'suman132j@gmail.com',
      role: UserRole.SUPERADMIN,
    },
    {
      email: 'work.suman.mishra@gmail.com',
      role: UserRole.ADMIN,
    },
    {
      email: 'new.work.suman@gmail.com',
      role: UserRole.EDITOR,
    },
    {
      email: 'dummy.suman.kiro@gmail.com',
      role: UserRole.FACULTY,
    },
    {
      email: 'dummy.suman.work@gmail.com',
      role: UserRole.FACULTY,
    },
  ];

  for (const user of specialUsers) {
    await prisma.specialUser.upsert({
      where: {
        email: user.email,
      },
      update: {
        role: user.role,
      },
      create: {
        email: user.email,
        role: user.role,
      },
    });

    console.log(`Seeded: ${user.email} -> ${user.role}`);
  }
}

async function main() {
  await seedSpecialUsers();
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    console.log('Seed process completed.');
  });
