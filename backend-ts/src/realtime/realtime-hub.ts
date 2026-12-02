import type { AuthenticatedUser } from '../auth/types.js';
import type { EventBusAdapter, RealtimeEventEnvelope } from '../outbox/types.js';

export type RealtimeTransport = 'ws' | 'sse';

export interface RealtimeClient {
  id: string;
  user: AuthenticatedUser;
  transport: RealtimeTransport;
  subscribedProjects: Set<string>;
  send: (serialized: string, envelope: RealtimeEventEnvelope) => void;
  close: () => void;
}

/**
 * Hub quản lý phòng theo `projectId`, nhận event từ `OutboxDispatcherService`
 * và đẩy tức thời xuống WebSocket / SSE client đã vượt qua kiểm tra RBAC.
 */
export class RealtimeHub implements EventBusAdapter {
  private readonly clients = new Map<string, RealtimeClient>();
  private readonly projectRooms = new Map<string, Set<string>>();

  registerClient(client: Omit<RealtimeClient, 'subscribedProjects'>): RealtimeClient {
    const fullClient: RealtimeClient = {
      ...client,
      subscribedProjects: new Set<string>(),
    };
    this.clients.set(client.id, fullClient);
    return fullClient;
  }

  unregisterClient(clientId: string): void {
    const client = this.clients.get(clientId);
    if (!client) return;

    for (const projectId of client.subscribedProjects) {
      const room = this.projectRooms.get(projectId);
      if (room) {
        room.delete(clientId);
        if (room.size === 0) {
          this.projectRooms.delete(projectId);
        }
      }
    }
    this.clients.delete(clientId);
  }

  subscribeProject(clientId: string, projectId: string): boolean {
    const client = this.clients.get(clientId);
    if (!client) return false;

    client.subscribedProjects.add(projectId);
    let room = this.projectRooms.get(projectId);
    if (!room) {
      room = new Set<string>();
      this.projectRooms.set(projectId, room);
    }
    room.add(clientId);
    return true;
  }

  unsubscribeProject(clientId: string, projectId: string): void {
    const client = this.clients.get(clientId);
    if (client) {
      client.subscribedProjects.delete(projectId);
    }
    const room = this.projectRooms.get(projectId);
    if (room) {
      room.delete(clientId);
      if (room.size === 0) {
        this.projectRooms.delete(projectId);
      }
    }
  }

  publish(event: RealtimeEventEnvelope): void {
    if (event.projectIds.length === 0) {
      return;
    }

    // Gộp theo clientId để tránh gửi trùng nếu 1 client subscribe nhiều project bị ảnh hưởng
    const targetClientIds = new Set<string>();
    for (const pid of event.projectIds) {
      const room = this.projectRooms.get(pid);
      if (!room) continue;
      for (const cid of room) {
        targetClientIds.add(cid);
      }
    }

    if (targetClientIds.size === 0) {
      return;
    }

    const serialized = JSON.stringify(event);
    for (const cid of targetClientIds) {
      const client = this.clients.get(cid);
      if (!client) continue;
      try {
        client.send(serialized, event);
      } catch {
        this.unregisterClient(cid);
      }
    }
  }

  closeAll(): void {
    for (const client of Array.from(this.clients.values())) {
      try {
        client.close();
      } catch {
        // Ignore close error during shutdown
      }
    }
    this.clients.clear();
    this.projectRooms.clear();
  }

  getStats(): { clients: number; rooms: number } {
    return {
      clients: this.clients.size,
      rooms: this.projectRooms.size,
    };
  }
}
