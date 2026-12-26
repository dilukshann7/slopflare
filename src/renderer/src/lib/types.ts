export interface Account {
  id: string;
  name: string;
  type?: string;
}

export interface Zone {
  id: string;
  name: string;
  status: string;
  paused?: boolean;
  type?: string;
  development_mode: number;
  name_servers: string[] | null;
  original_name_servers?: string[] | null;
  created_on: string;
  plan: { name: string };
  account: Account;
}

export interface DnsRecord {
  id: string;
  type: string;
  name: string;
  content?: string;
  data?: Record<string, unknown>;
  proxied?: boolean;
  proxiable?: boolean;
  ttl: number;
  priority?: number;
  comment?: string | null;
  modified_on?: string;
  locked?: boolean;
  meta?: {
    read_only?: boolean;
    /** NS records that hand the name to other nameservers, so that this record is not used. */
    shadowed_by?: string[];
    /** It is used all the same, as the address of such a nameserver. `dead_glue` says that it is not. */
    is_glue?: boolean;
    dead_glue?: boolean;
    /** How many records an NS record hides. */
    shadowed_records_count?: number;
  } | null;
  /** Written as name:value. */
  tags?: string[] | null;
  settings?: { flatten_cname?: boolean; ipv4_only?: boolean; ipv6_only?: boolean } | null;
  private_routing?: boolean;
}

export interface WorkerScript {
  id: string;
  /** ID that never changes. The API for builds knows Workers only by this. */
  tag?: string;
  created_on: string;
  modified_on: string;
  handlers?: string[] | null;
  has_assets?: boolean;
  last_deployed_from?: string;
  compatibility_date?: string;
  usage_model?: string;
  tags?: string[] | null;
  routes?: { id: string; pattern: string; script?: string }[] | null;
  /** Classes that the code exports, such as entrypoints. */
  named_handlers?: { name?: string; handlers?: string[] }[] | null;
}

export interface PagesDeployment {
  id: string;
  short_id: string;
  url: string;
  environment: 'production' | 'preview';
  created_on: string;
  aliases?: string[] | null;
  is_skipped?: boolean;
  /** Why nothing was built. */
  skip_reason?: string | null;
  latest_stage: { name: string; status: string; ended_on?: string | null } | null;
  stages?: { name: string; status: string; started_on?: string | null; ended_on?: string | null }[] | null;
  /** Null as long as the build has not said it. */
  uses_functions?: boolean | null;
  deployment_trigger?: { type: string; metadata?: { branch?: string; commit_hash?: string; commit_message?: string; commit_dirty?: boolean } };
}

export interface PagesProject {
  id: string;
  name: string;
  subdomain?: string;
  domains?: string[];
  framework?: string;
  production_branch?: string;
  created_on: string;
  latest_deployment?: PagesDeployment | null;
  canonical_deployment?: PagesDeployment | null;
}

export interface Bucket {
  name: string;
  creation_date: string;
  jurisdiction?: string;
  location?: string;
  storage_class?: string;
}

export interface R2Object {
  key: string;
  size: number;
  last_modified: string;
  etag?: string;
  storage_class?: string;
  http_metadata?: { contentType?: string };
}

export interface KvNamespace {
  id: string;
  title: string;
}

export interface KvKey {
  name: string;
  expiration?: number;
  metadata?: unknown;
}

export interface D1Database {
  uuid: string;
  name: string;
  created_at: string;
  file_size?: number;
  num_tables?: number;
  version?: string;
}

export interface D1Raw {
  success: boolean;
  results: { columns: string[]; rows: unknown[][] };
  meta: { duration?: number; rows_read?: number; rows_written?: number; changes?: number; served_by_region?: string };
}

export interface Tunnel {
  id: string;
  name: string;
  status: string;
  created_at: string;
  conns_active_at?: string | null;
  config_src?: string;
  connections?: { colo_name?: string; origin_ip?: string; client_version?: string }[];
}

export interface Queue {
  queue_id: string;
  queue_name: string;
  created_on?: string;
  producers_total_count?: number;
  consumers_total_count?: number;
  settings?: { delivery_paused?: boolean; message_retention_period?: number };
}
