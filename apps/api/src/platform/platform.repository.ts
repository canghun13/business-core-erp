// platform_admin(platform 소유). app_user와 관계가 없다.
import { Injectable } from '@nestjs/common';
import { Database, type Db } from '../common/database.js';

@Injectable()
export class PlatformRepository {
  constructor(private readonly database: Database) {}

  findByEmail(email: string, db: Db = this.database.prisma) {
    return db.platformAdmin.findUnique({
      where: { email },
      select: { id: true, status: true },
    });
  }

  async isActive(id: string): Promise<boolean> {
    const admin = await this.database.prisma.platformAdmin.findUnique({
      where: { id },
      select: { status: true },
    });
    return admin?.status === 'ACTIVE';
  }

  count() {
    return this.database.prisma.platformAdmin.count();
  }

  async create(db: Db, admin: { id: string; email: string; passwordHash: string }): Promise<void> {
    const now = new Date();
    await db.platformAdmin.createMany({ data: [{ ...admin, createdAt: now, updatedAt: now }] });
  }

  async setPassword(db: Db, id: string, passwordHash: string): Promise<void> {
    await db.platformAdmin.updateMany({
      where: { id },
      data: { passwordHash, updatedAt: new Date() },
    });
  }
}
