export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type Query = Record<string, string | number | boolean | undefined | null>;

export interface ApiRequest {
  method?: Method;
  /** Path below /client/v4, starting with a slash. Segments must already be URL-encoded. */
  path: string;
  query?: Query;
  /** Sent as JSON unless `text` is given. */
  body?: unknown;
  /** Raw request body, used for KV values. */
  text?: string;
  /** Send `text` as this content type. */
  contentType?: string;
  /** Sent as multipart/form-data. The encoder turns line breaks into CRLF, so send exact text as `files`. */
  form?: Record<string, string>;
  /** Text files added to the multipart body, used for Worker modules. */
  files?: Module[];
  /** R2 buckets in a jurisdiction need this header on every request. */
  jurisdiction?: string;
  /** Default storage class for a bucket, which Cloudflare only takes as a header. */
  storageClass?: 'Standard' | 'InfrequentAccess';
  /** Version that a change is based on, in quotes, for endpoints that ask for it. */
  ifMatch?: string;
  /** Return a successful body as text without looking for Cloudflare's JSON envelope. */
  raw?: boolean;
}

export interface Module {
  name: string;
  type: string;
  text: string;
}

export interface ApiError {
  code?: number;
  message: string;
}

export interface ApiResponse<T = unknown> {
  ok: boolean;
  status: number;
  ms: number;
  result?: T;
  resultInfo?: {
    page?: number;
    per_page?: number;
    count?: number;
    total_count?: number;
    total_pages?: number;
    cursor?: string;
    cursors?: { after?: string };
    next_cursor?: string | null;
    delimited?: string[];
    is_truncated?: boolean;
  };
  errors: ApiError[];
  /** Body as received, for responses that are not the usual JSON envelope. */
  text?: string;
  /** Set when the body is not valid UTF-8 text, or too large to show; `text` is then left out. `bytes` is missing if Cloudflare does not tell the size of a large body. `base64` is the content of a small picture. */
  binary?: { bytes?: number; contentType: string; base64?: string };
  /** Parts of a multipart answer. A part that is not text has no `text`. */
  modules?: { name: string; type: string; text?: string }[];
  /** Name of the module that Cloudflare runs first. */
  entrypoint?: string;
}

export interface AuthStatus {
  connected: boolean;
  /** Last four characters of the token, for recognition only. */
  hint?: string;
  expiresOn?: string;
  /** False when the token could not be encrypted or saved, in which case it lasts for this session only. */
  persisted: boolean;
  /** What the connect page has to tell after disconnecting, for example that the saved token could not be deleted. */
  warning?: string;
}

/** Progress of one file, with the bucket that it goes to. */
export interface UploadProgress extends UploadTarget {
  id: string;
  name: string;
  sent: number;
  total: number;
  state: 'active' | 'done' | 'error';
  error?: string;
}

export interface UploadTarget {
  accountId: string;
  bucket: string;
  prefix: string;
  jurisdiction?: string;
}

/** A video or a site on its way from this computer to Cloudflare. */
export interface Upload {
  id: string;
  kind: 'video' | 'site';
  accountId: string;
  /** Name of the file, or of the Pages project. */
  name: string;
  /** Where a site comes from, and the branch that it is published as. */
  site?: { folder: string; branch: string };
  /** `waiting`: the connection was lost, and the upload goes on by itself as soon as it is back. */
  state: 'queued' | 'active' | 'waiting' | 'done' | 'error' | 'cancelled';
  /** What is happening to a site. From `publish` on, it can no longer be cancelled. */
  step?: 'prepare' | 'send' | 'publish';
  /** Bytes, or files while a site is prepared. */
  sent: number;
  total: number;
  /** Where the site can be opened, once Cloudflare has published it. */
  url?: string;
  /** Cloudflare took the site, but had not finished when the app stopped looking. */
  unfinished?: boolean;
  /** The answer to the last request was lost, so the site may be published although the upload failed. */
  unsure?: boolean;
  failure?: Pick<ApiResponse, 'status' | 'errors'>;
}

/** What uploading a chosen folder to Pages would do. The folder itself is only known to the main process. */
export interface SitePlan {
  /** For `deploySite`. */
  id: string;
  folder: string;
  files: number;
  bytes: number;
  /** What is at the top of the folder. Folders have a number of files. */
  entries: { name: string; files?: number; bytes: number }[];
  skipped: { path: string; why: string }[];
  /** `_headers`, `_redirects`, `_routes.json` and `_worker.js`: they set up the site and are not published as files. */
  settings: string[];
  /** Why the folder cannot be uploaded. */
  problems: string[];
  notes: string[];
}

/** A file that the person chose. Where it is on the computer is only known to the main process. */
export interface ChosenFile {
  /** For `uploadFile`. */
  id: string;
  name: string;
  size: number;
}

/** What a running Worker reports. Only the fields that the app shows are listed. */
export interface TailEvent {
  outcome?: string;
  eventTimestamp?: number;
  event?: { request?: { method?: string; url?: string }; response?: { status?: number }; cron?: string; queue?: string; [key: string]: unknown } | null;
  logs?: { level?: string; message?: unknown; timestamp?: number }[];
  exceptions?: { name?: string; message?: string; stack?: string }[];
}

export type TailMessage = { id: string } & ({ kind: 'event'; event: TailEvent } | { kind: 'open' } | { kind: 'closed'; error?: string });

/** Where the app stands with its own new versions. */
export interface UpdateState {
  /** The version that is running. */
  version: string;
  /** Copies that were not installed do not update themselves. */
  supported: boolean;
  /** Looks for new versions without being asked. */
  auto: boolean;
  step: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready';
  /** The new version, if there is one. */
  next?: string;
  percent?: number;
  error?: string;
}

export interface Bridge {
  auth: {
    status(): Promise<AuthStatus>;
    connect(token: string): Promise<{ ok: boolean; error?: string; /** What Cloudflare answered, or why it could not be reached. */ detail?: string; status: AuthStatus }>;
    disconnect(): Promise<AuthStatus>;
  };
  request<T = unknown>(req: ApiRequest): Promise<ApiResponse<T>>;
  /** Asks where to save, then streams the response there. Resolves to null if cancelled. */
  download(req: ApiRequest, suggestedName: string): Promise<{ ok: boolean; path?: string; error?: string } | null>;
  /** Asks for files, and before replacing any, then uploads them to R2. Resolves to null if cancelled. */
  uploadToR2(target: UploadTarget): Promise<{ uploaded: number; failed: number } | null>;
  /** Asks for pictures, then adds them to Cloudflare Images. Resolves to null if cancelled. */
  uploadImages(accountId: string): Promise<{ uploaded: number; errors: string[] } | null>;
  /** Asks for videos, then adds them to Stream one after the other. Resolves to null if cancelled before that. */
  uploadVideos(accountId: string): Promise<Upload[] | null>;
  /** Asks for the folder of a finished site and looks into it, without sending anything. Resolves to null if cancelled. */
  chooseSite(target: { accountId: string; project: string }): Promise<SitePlan | null>;
  /** Uploads a folder from `chooseSite` to a Pages project and publishes it. Uploads for the project's production branch replace the live site. */
  deploySite(site: { id: string; accountId: string; project: string; branch: string; message?: string }): Promise<Upload>;
  onUpload(cb: (upload: Upload) => void): () => void;
  cancelUpload(id: string): Promise<void>;
  /** Asks for a file, for `uploadFile`. `extensions` without the dot, for example `['txt']`. Resolves to null if cancelled. */
  chooseFile(extensions: string[]): Promise<ChosenFile | null>;
  /** Sends a file from `chooseFile` as the body of a POST request, byte for byte. Only the paths listed in `src/main/uploads.ts` are allowed. Every other path is refused. */
  uploadFile<T = unknown>(id: string, path: string): Promise<ApiResponse<T>>;
  /** Asks where to save the text. Resolves to null if cancelled. */
  saveText(text: string, suggestedName: string): Promise<{ ok: boolean; path?: string; error?: string } | null>;
  tail: {
    /** Starts streaming a Worker's live logs and resolves to an ID for `stop`. */
    start(accountId: string, script: string): Promise<{ id?: string; /** Cloudflare sends nothing after this time, without closing the stream. */ expiresAt?: string; error?: string; status?: number }>;
    stop(id: string): Promise<void>;
    onMessage(cb: (m: TailMessage) => void): () => void;
  };
  onUploadProgress(cb: (p: UploadProgress) => void): () => void;
  updates: {
    state(): Promise<UpdateState>;
    check(): Promise<UpdateState>;
    download(): Promise<UpdateState>;
    /** Closes the app, installs the new version and opens it. Resolves to false if the user keeps the app open for an upload. */
    install(): Promise<boolean>;
    setAuto(on: boolean): Promise<UpdateState>;
    onChange(cb: (state: UpdateState) => void): () => void;
  };
  openExternal(url: string): Promise<void>;
  /** A secret stays out of the clipboard history of Windows. */
  copy(text: string, secret?: boolean): Promise<void>;
}
