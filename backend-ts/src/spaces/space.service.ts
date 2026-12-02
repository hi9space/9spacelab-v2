import type { Pool } from 'pg';
import type { RbacService } from '../auth/rbac.service.js';
import type { AuthenticatedUser } from '../auth/types.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../common/errors.js';
import type { TransactionRunner } from '../common/outbox.js';

export interface SpaceSummaryDto {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  is_public: boolean;
  node_count: number;
  edge_count: number;
  created_at: Date;
  updated_at: Date;
}

export interface SpaceNodeInput {
  nodeId: string;
  type: string;
  positionX: number;
  positionY: number;
  data?: Record<string, unknown> | null;
}

export interface SpaceEdgeInput {
  edgeId: string;
  sourceNodeId: string;
  targetNodeId: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
}

export class SpaceService {
  constructor(
    private readonly pool: Pool,
    private readonly txRunner: TransactionRunner,
    private readonly rbac: RbacService,
  ) {}

  async listSpaces(actor: AuthenticatedUser): Promise<SpaceSummaryDto[]> {
    const res = await this.pool.query<SpaceSummaryDto>(
      `SELECT s.id::text AS id,
              s.user_id::text AS user_id,
              s.name,
              s.description,
              s.is_public,
              COUNT(DISTINCT sn.id)::int AS node_count,
              COUNT(DISTINCT se.id)::int AS edge_count,
              s.created_at,
              s.updated_at
       FROM spaces s
       LEFT JOIN space_nodes sn ON sn.space_id = s.id
       LEFT JOIN space_edges se ON se.space_id = s.id
       WHERE s.user_id = $1 OR s.is_public = TRUE
       GROUP BY s.id
       ORDER BY s.updated_at DESC, s.id DESC`,
      [actor.id],
    );
    return res.rows;
  }

  async createSpace(
    input: { name: string; description?: string | null; isPublic?: boolean },
    actor: AuthenticatedUser,
  ): Promise<SpaceSummaryDto> {
    const name = input.name.trim();
    if (!name) {
      throw new ValidationError('Tên Space không được để trống.');
    }

    const res = await this.pool.query<{ id: string }>(
      `INSERT INTO spaces (user_id, name, description, is_public, created_at, updated_at)
       VALUES ($1, $2, $3, $4, NOW(), NOW())
       RETURNING id::text AS id`,
      [actor.id, name, input.description ?? null, input.isPublic ?? false],
    );
    return (await this.getSpaceDetail(res.rows[0]!.id, actor)).space;
  }

  async getSpaceDetail(
    spaceId: string,
    actor: AuthenticatedUser,
  ): Promise<{
    space: SpaceSummaryDto;
    nodes: Array<{
      id: string;
      node_id: string;
      type: string;
      position_x: number;
      position_y: number;
      data: Record<string, unknown> | null;
    }>;
    edges: Array<{
      id: string;
      edge_id: string;
      source_node_id: string;
      target_node_id: string;
      source_handle: string | null;
      target_handle: string | null;
    }>;
  }> {
    const spaceRes = await this.pool.query<SpaceSummaryDto>(
      `SELECT s.id::text AS id,
              s.user_id::text AS user_id,
              s.name,
              s.description,
              s.is_public,
              COUNT(DISTINCT sn.id)::int AS node_count,
              COUNT(DISTINCT se.id)::int AS edge_count,
              s.created_at,
              s.updated_at
       FROM spaces s
       LEFT JOIN space_nodes sn ON sn.space_id = s.id
       LEFT JOIN space_edges se ON se.space_id = s.id
       WHERE s.id = $1
       GROUP BY s.id
       LIMIT 1`,
      [spaceId],
    );
    const space = spaceRes.rows[0];
    if (!space) {
      throw new NotFoundError(`Space ${spaceId} not found.`);
    }

    if (!space.is_public && space.user_id !== actor.id && !this.rbac.isAdmin(actor)) {
      throw new ForbiddenError('Không có quyền truy cập Space này.');
    }

    const [nodesRes, edgesRes] = await Promise.all([
      this.pool.query<{
        id: string;
        node_id: string;
        type: string;
        position_x: string | number;
        position_y: string | number;
        data: Record<string, unknown> | null;
      }>(
        `SELECT id::text AS id, node_id, type, position_x, position_y, data
         FROM space_nodes
         WHERE space_id = $1
         ORDER BY id ASC`,
        [spaceId],
      ),
      this.pool.query<{
        id: string;
        edge_id: string;
        source_node_id: string;
        target_node_id: string;
        source_handle: string | null;
        target_handle: string | null;
      }>(
        `SELECT id::text AS id, edge_id, source_node_id, target_node_id, source_handle, target_handle
         FROM space_edges
         WHERE space_id = $1
         ORDER BY id ASC`,
        [spaceId],
      ),
    ]);

    return {
      space,
      nodes: nodesRes.rows.map((n) => ({
        ...n,
        position_x: Number(n.position_x),
        position_y: Number(n.position_y),
      })),
      edges: edgesRes.rows,
    };
  }

  async updateSpace(
    spaceId: string,
    input: { name?: string; description?: string | null; isPublic?: boolean },
    actor: AuthenticatedUser,
  ): Promise<SpaceSummaryDto> {
    await this.assertCanEditSpace(spaceId, actor);
    const current = (await this.getSpaceDetail(spaceId, actor)).space;
    const name = input.name !== undefined ? input.name.trim() : current.name;
    if (!name) {
      throw new ValidationError('Tên Space không được để trống.');
    }

    await this.pool.query(
      `UPDATE spaces
       SET name = $1, description = $2, is_public = $3, updated_at = NOW()
       WHERE id = $4`,
      [
        name,
        input.description !== undefined ? input.description : current.description,
        input.isPublic ?? current.is_public,
        spaceId,
      ],
    );

    return (await this.getSpaceDetail(spaceId, actor)).space;
  }

  async deleteSpace(spaceId: string, actor: AuthenticatedUser): Promise<{ deleted: boolean }> {
    await this.assertCanEditSpace(spaceId, actor);
    const res = await this.pool.query(`DELETE FROM spaces WHERE id = $1`, [spaceId]);
    return { deleted: (res.rowCount ?? 0) > 0 };
  }

  async saveSpaceGraph(
    spaceId: string,
    input: { nodes: SpaceNodeInput[]; edges: SpaceEdgeInput[] },
    actor: AuthenticatedUser,
  ): Promise<{ nodeCount: number; edgeCount: number }> {
    await this.assertCanEditSpace(spaceId, actor);

    const nodeIds = new Set(input.nodes.map((n) => n.nodeId));
    for (const edge of input.edges) {
      if (!nodeIds.has(edge.sourceNodeId) || !nodeIds.has(edge.targetNodeId)) {
        throw new ValidationError(
          `Edge ${edge.edgeId} references unknown node (${edge.sourceNodeId} -> ${edge.targetNodeId}).`,
        );
      }
    }

    return this.txRunner.withTransaction(async (tx) => {
      await tx.query(`SELECT id FROM spaces WHERE id = $1 FOR UPDATE`, [spaceId]);
      await tx.query(`DELETE FROM space_edges WHERE space_id = $1`, [spaceId]);
      await tx.query(`DELETE FROM space_nodes WHERE space_id = $1`, [spaceId]);

      for (const n of input.nodes) {
        await tx.query(
          `INSERT INTO space_nodes (space_id, node_id, type, position_x, position_y, data, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW(), NOW())`,
          [spaceId, n.nodeId, n.type, n.positionX, n.positionY, JSON.stringify(n.data ?? null)],
        );
      }

      for (const e of input.edges) {
        await tx.query(
          `INSERT INTO space_edges (space_id, edge_id, source_node_id, target_node_id, source_handle, target_handle, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())`,
          [
            spaceId,
            e.edgeId,
            e.sourceNodeId,
            e.targetNodeId,
            e.sourceHandle ?? null,
            e.targetHandle ?? null,
          ],
        );
      }

      await tx.query(`UPDATE spaces SET updated_at = NOW() WHERE id = $1`, [spaceId]);
      return { nodeCount: input.nodes.length, edgeCount: input.edges.length };
    });
  }

  /**
   * Kiểm tra đồ thị Space bằng Kahn Topological Sort (phát hiện chu trình trước khi execute).
   */
  async validateSpaceDag(
    spaceId: string,
    actor: AuthenticatedUser,
  ): Promise<{
    valid: boolean;
    hasCycle: boolean;
    topologicalOrder: string[];
    cycleNodeIds: string[];
  }> {
    const { nodes, edges } = await this.getSpaceDetail(spaceId, actor);
    const inDegree = new Map<string, number>();
    const adj = new Map<string, string[]>();

    for (const n of nodes) {
      inDegree.set(n.node_id, 0);
      adj.set(n.node_id, []);
    }

    for (const e of edges) {
      if (!inDegree.has(e.source_node_id) || !inDegree.has(e.target_node_id)) continue;
      adj.get(e.source_node_id)!.push(e.target_node_id);
      inDegree.set(e.target_node_id, (inDegree.get(e.target_node_id) ?? 0) + 1);
    }

    const queue: string[] = [];
    for (const [nodeId, deg] of inDegree.entries()) {
      if (deg === 0) queue.push(nodeId);
    }

    const order: string[] = [];
    while (queue.length > 0) {
      const u = queue.shift()!;
      order.push(u);
      for (const v of adj.get(u) ?? []) {
        const nextDeg = (inDegree.get(v) ?? 0) - 1;
        inDegree.set(v, nextDeg);
        if (nextDeg === 0) queue.push(v);
      }
    }

    const cycleNodeIds = Array.from(inDegree.entries())
      .filter(([, deg]) => deg > 0)
      .map(([id]) => id);

    return {
      valid: cycleNodeIds.length === 0,
      hasCycle: cycleNodeIds.length > 0,
      topologicalOrder: order,
      cycleNodeIds,
    };
  }

  private async assertCanEditSpace(spaceId: string, actor: AuthenticatedUser): Promise<void> {
    const res = await this.pool.query<{ user_id: string }>(
      `SELECT user_id::text AS user_id FROM spaces WHERE id = $1 LIMIT 1`,
      [spaceId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundError(`Space ${spaceId} not found.`);
    }
    if (this.rbac.isAdmin(actor) || row.user_id === actor.id) {
      return;
    }
    throw new ForbiddenError('Chỉ chủ sở hữu Space hoặc admin mới có quyền chỉnh sửa.');
  }
}
