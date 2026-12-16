import type Database from 'better-sqlite3'
import type { TaskRecord, TaskStatus, TaskStepRecord, TaskWithSteps } from '../shared/types'

interface TaskRow {
  id: string
  profile_id: string | null
  profile_name: string | null
  goal: string
  status: TaskStatus
  result: string | null
  cost_usd: number | null
  created_at: string
  finished_at: string | null
}

interface TaskStepRow {
  id: string
  task_id: string
  step_index: number
  tool: string
  detail: string | null
  screenshot_path: string | null
  created_at: string
}

function toTaskRecord(row: TaskRow): TaskRecord {
  return {
    id: row.id,
    profileId: row.profile_id,
    profileName: row.profile_name,
    goal: row.goal,
    status: row.status,
    result: row.result,
    costUsd: row.cost_usd ?? 0,
    createdAt: row.created_at,
    finishedAt: row.finished_at
  }
}

function toTaskStepRecord(row: TaskStepRow): TaskStepRecord {
  return {
    id: row.id,
    taskId: row.task_id,
    stepIndex: row.step_index,
    tool: row.tool,
    detail: row.detail ?? '',
    screenshotPath: row.screenshot_path,
    createdAt: row.created_at
  }
}

export function createTaskRow(
  db: Database.Database,
  params: { id: string; profileId: string; goal: string; createdAt: string }
): void {
  db.prepare(
    'INSERT INTO tasks (id, profile_id, goal, status, result, cost_usd, created_at, finished_at) VALUES (?, ?, ?, ?, NULL, 0, ?, NULL)'
  ).run(params.id, params.profileId, params.goal, 'running', params.createdAt)
}

export function insertTaskStepRow(
  db: Database.Database,
  params: {
    id: string
    taskId: string
    stepIndex: number
    tool: string
    detail: string
    screenshotPath: string | null
    createdAt: string
  }
): void {
  db.prepare(
    'INSERT INTO task_steps (id, task_id, step_index, tool, detail, screenshot_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    params.id,
    params.taskId,
    params.stepIndex,
    params.tool,
    params.detail,
    params.screenshotPath,
    params.createdAt
  )
}

export function updateTaskStatus(
  db: Database.Database,
  taskId: string,
  status: TaskStatus
): void {
  db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run(status, taskId)
}

export function finishTaskRow(
  db: Database.Database,
  params: {
    id: string
    status: 'completed' | 'failed' | 'stopped'
    result: string
    costUsd: number
    finishedAt: string
  }
): void {
  db.prepare(
    'UPDATE tasks SET status = ?, result = ?, cost_usd = ?, finished_at = ? WHERE id = ?'
  ).run(params.status, params.result, params.costUsd, params.finishedAt, params.id)
}

export function listTasks(db: Database.Database): TaskRecord[] {
  const rows = db
    .prepare(
      `SELECT t.id, t.profile_id, p.name AS profile_name, t.goal, t.status, t.result, t.cost_usd, t.created_at, t.finished_at
       FROM tasks t
       LEFT JOIN profiles p ON t.profile_id = p.id
       ORDER BY t.created_at DESC`
    )
    .all() as TaskRow[]
  return rows.map(toTaskRecord)
}

export function getTaskWithSteps(db: Database.Database, taskId: string): TaskWithSteps | null {
  if (typeof taskId !== 'string' || !taskId) return null
  const taskRow = db
    .prepare(
      `SELECT t.id, t.profile_id, p.name AS profile_name, t.goal, t.status, t.result, t.cost_usd, t.created_at, t.finished_at
       FROM tasks t
       LEFT JOIN profiles p ON t.profile_id = p.id
       WHERE t.id = ?`
    )
    .get(taskId) as TaskRow | undefined
  if (!taskRow) return null

  const stepRows = db
    .prepare(
      `SELECT id, task_id, step_index, tool, detail, screenshot_path, created_at
       FROM task_steps
       WHERE task_id = ?
       ORDER BY step_index ASC`
    )
    .all(taskId) as TaskStepRow[]

  return {
    ...toTaskRecord(taskRow),
    steps: stepRows.map(toTaskStepRecord)
  }
}
