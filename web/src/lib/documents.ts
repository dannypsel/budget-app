import { createContext, useContext } from 'react'

export type DocumentRow = { name: string; revision: number; payload: unknown }
export type Write = (name: string, payload: unknown, revision: number) => Promise<void>

// One instance per authenticated session. Never persist the in-memory cache to disk.
export class Documents {
  private values = new Map<string, string>()
  private revisions = new Map<string, number>()
  private pending = new Set<string>()
  private running = false
  failed = false
  private write: Write
  private notify: () => void
  constructor(rows: DocumentRow[], write: Write, notify: () => void) {
    this.write = write
    this.notify = notify
    for (const row of rows) {
      this.values.set(row.name, JSON.stringify(row.payload))
      this.revisions.set(row.name, row.revision)
    }
  }
  getItem(name: string) {
    return this.values.get(name) ?? null
  }
  get dirty() {
    return this.pending.size > 0
  }
  setItem(name: string, raw: string) {
    if (this.values.get(name) === raw) return
    JSON.parse(raw)
    this.values.set(name, raw)
    this.pending.add(name)
    void this.flush()
  }
  exportPending() {
    return Object.fromEntries(
      [...this.pending].map((name) => [name, JSON.parse(this.values.get(name)!)]),
    )
  }
  async flush() {
    if (this.running || this.failed) return
    this.running = true
    this.notify()
    try {
      while (this.pending.size) {
        const name = [...this.pending][0]
        const raw = this.values.get(name)!
        const revision = this.revisions.get(name) ?? 0
        await this.write(name, JSON.parse(raw), revision)
        this.revisions.set(name, revision + 1)
        if (this.values.get(name) === raw) this.pending.delete(name)
      }
    } catch {
      this.failed = true
    } finally {
      this.running = false
      this.notify()
    }
  }
  retry() {
    this.failed = false
    return this.flush()
  }
}
export const DocumentContext = createContext<Documents | null>(null)
export function useDocuments() {
  const docs = useContext(DocumentContext)
  if (!docs) throw Error('Missing authenticated document provider')
  return docs
}
