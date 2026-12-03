import { openDatabase } from './db.ts'
import { ResearchService } from './research.ts'
import { TaskService } from './task.ts'
import { WayfinderService } from './wayfinder.ts'

export interface Harness {
  task: TaskService
  wayfinder: WayfinderService
  research: ResearchService
  close(): void
}

export function openHarness(path: string, options?: { now?: () => number, windowSize?: number, concentration?: number }): Harness {
  const db = openDatabase(path)
  const now = options?.now ?? (() => Date.now())
  const task = new TaskService(db, now)
  const wayfinder = new WayfinderService(db, task, now)
  const research = new ResearchService(db, wayfinder, now, options?.windowSize, options?.concentration)
  wayfinder.attachResearch(research)
  task.onTerminal(result => {
    wayfinder.ingest(result)
    research.ingest(result)
  })
  return { task, wayfinder, research, close: () => db.close() }
}

export { FlowError } from './errors.ts'
