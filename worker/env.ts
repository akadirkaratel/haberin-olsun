/** D1'in kullandığımız kadarının tipi. */
export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number; last_row_id: number } }>;
}

export interface Database {
  prepare(sql: string): Statement;
  /** Tek ağ çağrısıyla sırayla çalıştırır. */
  batch<T = unknown>(statements: Statement[]): Promise<{ results: T[]; meta: { changes: number } }[]>;
}

/** Workers AI bağlantısı. */
export interface Ai {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export interface Env {
  DB: Database;
  AI: Ai;
  APP_PASSWORD: string;
}
