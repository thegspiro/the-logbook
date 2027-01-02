/**
 * Another application's database — wire types.
 *
 * snake_case, matching `backend/app/schemas/outside_database.py`, which carries
 * no camelCase alias generator.
 */

export interface OutsideDatabaseStatus {
  connected: boolean;
  host: string | null;
  port: number | null;
  database: string | null;
  username: string | null;
  tls_mode: 'verify' | 'verify_ca' | 'encrypt_only' | null;
}

export interface OutsideColumn {
  name: string;
  column_type: string;
  nullable: boolean;
  primary_key: boolean;
  comment: string;
  /** False for pictures and other binary contents, which are never read. */
  readable: boolean;
  /** True when the sample says only whether a value is there. */
  sample_hidden: boolean;
}

export interface OutsideTable {
  name: string;
  is_view: boolean;
  /** The other server's estimate; null for a view. */
  estimated_rows: number | null;
  comment: string;
  columns: OutsideColumn[];
}

export interface OutsideDatabaseOverview {
  server_version: string;
  /** The address the other server sees The Logbook connect from. */
  seen_as: string | null;
  write_access: 'none' | 'can_write' | 'unknown';
  tables: OutsideTable[];
  tables_truncated: boolean;
}

export interface OutsideTableSample {
  table: OutsideTable;
  row_count: number;
  row_count_capped: boolean;
  rows: Record<string, string | null>[];
}
