export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
  accountGroup: string;
  roles: string[];
  workspaceId: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  color: string;
  status: string;
  owner_id: string;
  member_role: string;
  task_count: number;
}

export interface SectionItem {
  id: string;
  name: string;
  rank: string;
  is_done: boolean;
}

export interface BoardTaskItem {
  task_id: string;
  section_id: string;
  rank: string;
  is_primary: boolean;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  start_at: string | null;
  due_at: string | null;
  assignee_id: string | null;
  assignee_name: string | null;
}

export interface ProjectDependencyEdge {
  id: string;
  blocking_task_id: string;
  blocked_task_id: string;
}

export interface ProjectMemberItem {
  id: string;
  name: string;
  email: string | null;
  role: string;
}

export interface ProjectBoardResponse {
  projectId: string;
  project: {
    id: string;
    name: string;
    color: string;
    status: string;
    owner_id: string;
  } | null;
  canEdit: boolean;
  sections: SectionItem[];
  tasks: BoardTaskItem[];
  dependencies: ProjectDependencyEdge[];
  members: ProjectMemberItem[];
}

export interface DependencyNode {
  id: string;
  title: string;
  start_at: string | null;
  due_at: string | null;
}

export interface TaskDependenciesResponse {
  taskId: string;
  blockedBy: DependencyNode[];
  blocking: DependencyNode[];
}

export type ShiftMode = 'MAINTAIN_BUFFER' | 'CONSUME_BUFFER';

export interface ShiftedTaskDate {
  taskId: string;
  oldStartAt: string | null;
  newStartAt: string | null;
  oldDueAt: string | null;
  newDueAt: string | null;
}

export interface ShiftDatesResponse {
  workspaceId: string;
  rootTaskId: string;
  shiftMode: ShiftMode;
  shiftedTasks: ShiftedTaskDate[];
}

export interface MoveTaskResponse {
  projectId: string;
  taskId: string;
  sectionId: string;
  rank: string;
  rebalanced: boolean;
  eventType: 'task.moved' | 'task.section_changed';
}

export interface WorkGraphRealtimeEvent {
  type: 'workgraph.event';
  eventId: string;
  eventType: string;
  workspaceId: string;
  projectIds: string[];
  aggregateType: string;
  aggregateId: string;
  actorId: string | null;
  payload: Record<string, unknown>;
  occurredAt: string;
}

export class V2ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly cyclePath?: string[];

  constructor(message: string, status: number, code: string, cyclePath?: string[]) {
    super(message);
    this.name = 'V2ApiError';
    this.status = status;
    this.code = code;
    if (cyclePath) {
      this.cyclePath = cyclePath;
    }
  }
}

/**
 * So sánh chuỗi Lexorank Base-62 theo đúng ASCII byte-order (`COLLATE "C"`), tuyệt đối không dùng `localeCompare`.
 */
export function compareRanks(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  const json = (await res.json().catch(() => null)) as {
    ok?: boolean;
    data?: T;
    error?: { code?: string; message?: string; cyclePath?: string[] };
  } | null;

  if (!res.ok || !json?.ok) {
    throw new V2ApiError(
      json?.error?.message ?? `HTTP ${res.status}`,
      res.status,
      json?.error?.code ?? 'API_ERROR',
      json?.error?.cyclePath,
    );
  }

  return json.data as T;
}

export async function loginV2(input: {
  login: string;
  password: string;
  workspaceId?: string;
}): Promise<{ accessToken: string; user: AuthenticatedUser }> {
  return apiRequest('/api/v2/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function logoutV2(): Promise<void> {
  await fetch('/api/v2/auth/logout', {
    method: 'POST',
    credentials: 'include',
  });
}

export async function getMeV2(): Promise<{ user: AuthenticatedUser; authSource: string }> {
  return apiRequest('/api/v2/auth/me');
}

export async function listProjectsV2(): Promise<{ projects: ProjectSummary[] }> {
  return apiRequest('/api/v2/projects');
}

export async function getProjectBoardV2(projectId: string): Promise<ProjectBoardResponse> {
  return apiRequest(`/api/v2/projects/${projectId}/board`);
}

export async function createTaskV2(
  projectId: string,
  input: {
    title: string;
    sectionId?: string;
    priority?: 'Low' | 'Medium' | 'High' | 'Urgent';
  },
): Promise<{
  projectId: string;
  sectionId: string;
  taskId: string;
  title: string;
  status: string;
  priority: string;
  rank: string;
  startAt: string | null;
  dueAt: string | null;
}> {
  return apiRequest(`/api/v2/projects/${projectId}/tasks`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function moveTaskV2(
  projectId: string,
  taskId: string,
  input: {
    targetSectionId: string;
    prevTaskId: string | null;
    nextTaskId: string | null;
  },
): Promise<MoveTaskResponse> {
  return apiRequest(`/api/v2/projects/${projectId}/tasks/${taskId}/move`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function getTaskDependenciesV2(taskId: string): Promise<TaskDependenciesResponse> {
  return apiRequest(`/api/v2/tasks/${taskId}/dependencies`);
}

export async function addTaskDependencyV2(
  taskId: string,
  input: { blockingTaskId?: string; blockedTaskId?: string },
): Promise<{ alreadyExisted: boolean }> {
  return apiRequest(`/api/v2/tasks/${taskId}/dependencies`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function removeTaskDependencyV2(
  taskId: string,
  otherTaskId: string,
  direction: 'blocking' | 'blocked_by',
): Promise<{ removed: boolean }> {
  return apiRequest(
    `/api/v2/tasks/${taskId}/dependencies/${otherTaskId}?direction=${direction}`,
    { method: 'DELETE' },
  );
}

export async function shiftTaskDatesV2(
  taskId: string,
  input: {
    newStartAt: string | null;
    newDueAt: string | null;
    shiftMode: ShiftMode;
  },
): Promise<ShiftDatesResponse> {
  return apiRequest(`/api/v2/tasks/${taskId}/shift-dates`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function createSectionV2(
  projectId: string,
  input: { name: string; isDone?: boolean },
): Promise<{ id: string; projectId: string; name: string; rank: string; isDone: boolean }> {
  return apiRequest(`/api/v2/projects/${projectId}/sections`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function renameSectionV2(
  projectId: string,
  sectionId: string,
  input: { name?: string; isDone?: boolean },
): Promise<{ id: string; projectId: string; name: string; rank: string; isDone: boolean }> {
  return apiRequest(`/api/v2/projects/${projectId}/sections/${sectionId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function moveSectionV2(
  projectId: string,
  sectionId: string,
  input: { prevSectionId: string | null; nextSectionId: string | null },
): Promise<{ projectId: string; sectionId: string; rank: string; rebalanced: boolean }> {
  return apiRequest(`/api/v2/projects/${projectId}/sections/${sectionId}/move`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateTaskV2(
  taskId: string,
  input: {
    title?: string;
    description?: string | null;
    priority?: 'Low' | 'Medium' | 'High' | 'Urgent';
    assigneeId?: string | null;
  },
): Promise<{
  taskId: string;
  title: string;
  description: string | null;
  priority: string;
  assigneeId: string | null;
}> {
  return apiRequest(`/api/v2/tasks/${taskId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function deleteTaskV2(
  taskId: string,
): Promise<{ taskId: string; deleted: boolean }> {
  return apiRequest(`/api/v2/tasks/${taskId}`, {
    method: 'DELETE',
  });
}
