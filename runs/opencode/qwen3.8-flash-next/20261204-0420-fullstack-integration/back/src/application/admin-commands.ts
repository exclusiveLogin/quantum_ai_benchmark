// Команда администратора: смена роли — отдельная операция (DOMAIN.md «User»),
// права проверяются guard'ом на этой операции (S22).

import { UserRepository } from '../domain/ports';
import { ConflictError, NotFoundError, ValidationError } from './errors';
import { EventBus } from './event-bus';
import { log } from '../observability';

export class AdminCommands {
  constructor(
    private readonly users: UserRepository,
    private readonly bus: EventBus,
  ) {}

  async changeUserRole(actorId: string, targetUserId: string, roleRaw: unknown): Promise<{ id: string; role: string }> {
    const user = await this.users.findById(targetUserId);
    if (!user) throw new NotFoundError();

    try {
      user.changeRole(roleRaw); // значение роли валидирует домен (Role.from)
    } catch {
      throw new ValidationError([{ field: 'role', rule: 'user или admin' }]);
    }

    if (actorId === targetUserId && user.role !== 'admin') {
      // админ не может снять с себя последние полномочия — защита от самоблокировки стенда
      throw new ConflictError('нельзя понизить собственную роль');
    }

    await this.users.update(user);
    await this.bus.publish(user.pullDomainEvents());
    log.info('роль изменена', { actor: actorId, target: targetUserId, role: user.role });
    return { id: user.id, role: user.role };
  }
}
