// Доменные события (DOMAIN.md). Поднимаются внутри агрегатов, публикуются после фиксации транзакции.

import { DomainEvent } from './shared';

function base<T extends string>(type: T, aggregateId: string): { type: T; occurredAt: Date; aggregateId: string } {
  return { type, occurredAt: new Date(), aggregateId };
}

export interface CoreCreated extends DomainEvent { readonly type: 'CoreCreated'; readonly ownerId: string; readonly name: string }
export interface PresetApplied extends DomainEvent { readonly type: 'PresetApplied'; readonly presetId: string }
export interface TopologyChanged extends DomainEvent { readonly type: 'TopologyChanged'; readonly topologyId: string }
export interface AccentChanged extends DomainEvent { readonly type: 'AccentChanged'; readonly accentId: string }
export interface ParticleCountChanged extends DomainEvent { readonly type: 'ParticleCountChanged'; readonly particleCount: number }
export interface SliderChanged extends DomainEvent { readonly type: 'SliderChanged'; readonly fields: readonly string[] }
export interface NodeSelected extends DomainEvent { readonly type: 'NodeSelected'; readonly nodeId: string }
export interface NodeDeselected extends DomainEvent { readonly type: 'NodeDeselected'; readonly nodeId: string }
export interface SelectionCleared extends DomainEvent { readonly type: 'SelectionCleared' }
export interface TelemetryAppended extends DomainEvent { readonly type: 'TelemetryAppended'; readonly level: string; readonly code: string }

export interface UserRegistered extends DomainEvent { readonly type: 'UserRegistered'; readonly email: string; readonly role: string }
export interface UserRoleChanged extends DomainEvent { readonly type: 'UserRoleChanged'; readonly role: string }
export interface SessionIssued extends DomainEvent { readonly type: 'SessionIssued'; readonly familyId: string }
export interface SessionRevoked extends DomainEvent { readonly type: 'SessionRevoked'; readonly familyId: string; readonly reason: string }

export const events = {
  coreCreated: (aggregateId: string, ownerId: string, name: string): CoreCreated =>
    ({ ...base('CoreCreated', aggregateId), ownerId, name }),
  presetApplied: (aggregateId: string, presetId: string): PresetApplied =>
    ({ ...base('PresetApplied', aggregateId), presetId }),
  topologyChanged: (aggregateId: string, topologyId: string): TopologyChanged =>
    ({ ...base('TopologyChanged', aggregateId), topologyId }),
  accentChanged: (aggregateId: string, accentId: string): AccentChanged =>
    ({ ...base('AccentChanged', aggregateId), accentId }),
  particleCountChanged: (aggregateId: string, particleCount: number): ParticleCountChanged =>
    ({ ...base('ParticleCountChanged', aggregateId), particleCount }),
  sliderChanged: (aggregateId: string, fields: readonly string[]): SliderChanged =>
    ({ ...base('SliderChanged', aggregateId), fields }),
  nodeSelected: (aggregateId: string, nodeId: string): NodeSelected =>
    ({ ...base('NodeSelected', aggregateId), nodeId }),
  nodeDeselected: (aggregateId: string, nodeId: string): NodeDeselected =>
    ({ ...base('NodeDeselected', aggregateId), nodeId }),
  selectionCleared: (aggregateId: string): SelectionCleared =>
    ({ ...base('SelectionCleared', aggregateId) }),
  telemetryAppended: (aggregateId: string, level: string, code: string): TelemetryAppended =>
    ({ ...base('TelemetryAppended', aggregateId), level, code }),
  userRegistered: (aggregateId: string, email: string, role: string): UserRegistered =>
    ({ ...base('UserRegistered', aggregateId), email, role }),
  userRoleChanged: (aggregateId: string, role: string): UserRoleChanged =>
    ({ ...base('UserRoleChanged', aggregateId), role }),
  sessionIssued: (userId: string, familyId: string): SessionIssued =>
    ({ ...base('SessionIssued', userId), familyId }),
  sessionRevoked: (userId: string, familyId: string, reason: string): SessionRevoked =>
    ({ ...base('SessionRevoked', userId), familyId, reason }),
};
