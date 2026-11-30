import type {
  SqlBatchResult,
  SqlDatabase,
  SqlStatementSpec,
} from "./projects-repository";

/**
 * Adaptadores para os dois motores que o projeto usa: o D1 em produção e o
 * `node:sqlite` nos testes. O repositório fala apenas com o contrato
 * `SqlDatabase`, então a mesma lógica de concorrência é exercida nos dois.
 */

type D1PreparedStatement = {
  bind(...params: unknown[]): D1PreparedStatement;
  all<T>(): Promise<{ results: T[]; meta: { rows_written?: number } }>;
};

type D1Like = {
  prepare(sql: string): D1PreparedStatement;
  batch<T>(
    statements: D1PreparedStatement[],
  ): Promise<{ results: T[]; meta: { rows_written?: number } }[]>;
};

export function d1Database(database: D1Like): SqlDatabase {
  const prepare = (spec: SqlStatementSpec) =>
    database.prepare(spec.sql).bind(...spec.params);
  return {
    async select<T>(spec: SqlStatementSpec) {
      const result = await prepare(spec).all<T>();
      return result.results ?? [];
    },
    async batch(specs: readonly SqlStatementSpec[]) {
      // `batch` do D1 roda os comandos numa única transação implícita.
      const results = await database.batch(specs.map(prepare));
      return results.map<SqlBatchResult>((result) => ({
        rowsAffected: result.meta?.rows_written ?? 0,
      }));
    },
  };
}

type NodeSqliteStatement = {
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): { changes: number | bigint };
};

type NodeSqliteLike = {
  prepare(sql: string): NodeSqliteStatement;
  exec(sql: string): void;
};

export function nodeSqliteDatabase(database: NodeSqliteLike): SqlDatabase {
  return {
    async select<T>(spec: SqlStatementSpec) {
      return database.prepare(spec.sql).all(...spec.params) as T[];
    },
    async batch(specs: readonly SqlStatementSpec[]) {
      // Espelha a atomicidade do `batch` do D1: ou todos os comandos valem, ou
      // nenhum vale. Sem isso o teste não exercitaria a mesma garantia.
      database.exec("BEGIN");
      try {
        const results = specs.map<SqlBatchResult>((spec) => {
          const outcome = database.prepare(spec.sql).run(...spec.params);
          return { rowsAffected: Number(outcome.changes) };
        });
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
