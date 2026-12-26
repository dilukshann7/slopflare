export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
/** A list is sent as the same parameter several times. */
export type Query = Record<string, string | number | boolean | undefined | null | string[]>;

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
    /** Email security: where the next page starts. */
    next?: string | null;
  };
  /** What Cloudflare tells beside the result, for example about a page that Browser Run opened. */
  meta?: unknown;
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

/** A saved API token, as the interface may see it. */
export interface Login {
  id: string;
  /** Empty until the person or the app gives it one. */
  name: string;
  /** Last four characters of the token, for recognition only. */
  hint: string;
  expiresOn?: string;
  /** False when the token could not be encrypted or saved, in which case it lasts for this session only. */
  persisted: boolean;
  /** Cloudflare did not accept the token when it was last asked. */
  refused: boolean;
}

export interface AuthStatus {
  connected: boolean;
  /** ID of the login in use. */
  login?: string;
  /** Everything that is saved, by name. */
  logins: Login[];
  /** The file with the saved logins, if it exists but cannot be read. */
  unreadable?: string;
  /** What the person has to know after removing a login, for example that its token could not be deleted. */
  warning?: string;
}

export interface AuthResult {
  ok: boolean;
  error?: string;
  /** What Cloudflare answered, or why it could not be reached. */
  detail?: string;
  /** Cloudflare does not accept the token of a saved login any more. */
  refused?: boolean;
  /** Stopped with `cancel`. */
  cancelled?: boolean;
}

/** What ends together with the login in use. */
export interface Running {
  uploads: number;
  /** Uploads that Cloudflare is publishing already. Nothing stops them. */
  publishing: number;
  downloads: number;
  /** Files that are imported into a database or namespace. */
  imports?: number;
}

/** Where files go to in a bucket. */
export interface UploadTarget {
  accountId: string;
  bucket: string;
  prefix: string;
  jurisdiction?: string;
}

/** Files on their way to or from a bucket. */
export interface BucketFiles {
  bucket: string;
  jurisdiction: string;
  files: number;
  done: number;
  /** The file that is on its way. */
  now?: string;
  /** Up to 100 of the files that failed, and why. */
  problems: { name: string; why: string }[];
  /** How many failed in all. */
  failed: number;
}

/** A video, a site or files for a bucket on their way from this computer to Cloudflare. */
export interface Upload {
  id: string;
  kind: 'video' | 'site' | 'r2';
  accountId: string;
  /** Name of the file, of the Pages project, or of what goes to a bucket. */
  name: string;
  /** Where a site comes from, and the branch that it is published as. */
  site?: { folder: string; branch: string };
  r2?: BucketFiles;
  /** `waiting`: the connection was lost, and the upload goes on by itself as soon as it is back. Files for a bucket can also be `paused`, with a `failure` if the app did that itself. */
  state: 'queued' | 'active' | 'waiting' | 'paused' | 'done' | 'error' | 'cancelled';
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
  /** Parts of a large file could not be deleted at Cloudflare. */
  leftover?: boolean;
  /** Files are left that can be sent once more, with `uploadAgain`. */
  again?: boolean;
  failure?: Pick<ApiResponse, 'status' | 'errors'>;
}

/** What uploading chosen files to a bucket would do. Where they are on the computer is only known to the main process. */
export interface BucketPlan {
  /** For `sendToR2`. */
  id: string;
  files: number;
  bytes: number;
  /** What was chosen. Folders have a number of files. */
  entries: { name: string; files?: number; bytes: number }[];
  /** How many of the files would replace others, and up to 100 of their names. */
  replaces: number;
  existing: string[];
  /** The bucket has too many files to look at all of them, so more than these may be replaced. */
  unsure?: boolean;
  skipped: { path: string; why: string }[];
  /** Why nothing can be uploaded. */
  problems: string[];
  notes: string[];
}

/** What to download from a bucket: files with their names, and folders with everything in them. */
export interface BucketChoice extends UploadTarget {
  /** `rare`: in infrequent access, where reading costs extra. `packed`: stored with a Content-Encoding that is undone on the way. */
  files: { key: string; size: number; rare?: boolean; packed?: boolean }[];
  folders: string[];
}

/** What downloading files from a bucket would do. */
export interface DownloadPlan {
  /** For `saveFromR2`. */
  id: string;
  /** The folder on this computer. */
  folder: string;
  files: number;
  bytes: number;
  /** Space that is left on the drive, if Windows tells it. */
  free?: number;
  /** How many get another name here, because Windows does not allow theirs or it is taken, and up to 100 of them. */
  renamed: number;
  names: { from: string; to: string }[];
  problems: string[];
  notes: string[];
}

/** Files on their way from a bucket to this computer. */
export interface Download {
  id: string;
  accountId: string;
  r2: BucketFiles;
  folder: string;
  state: 'active' | 'waiting' | 'done' | 'error' | 'cancelled';
  saved: number;
  total: number;
  /** Files are left that can be tried once more, with `saveAgain`. */
  again?: boolean;
  failure?: Pick<ApiResponse, 'status' | 'errors'>;
}

/** Parts of a large file that never became a file. */
export interface UnfinishedUpload {
  key: string;
  uploadId: string;
  started?: string;
  /** This app is still sending it. */
  running?: boolean;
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

/** A database or a namespace of an account. */
export interface DataPlace {
  accountId: string;
  id: string;
  name: string;
}

/** What to export from a database. Without `tables`, all of them. */
export interface SqlChoice {
  tables: string[];
  contents: 'all' | 'schema' | 'data';
}

/** What a chosen SQL file would do, as far as reading it tells. */
export interface SqlPlan {
  /** For `importSql`. */
  id: string;
  file: string;
  size: number;
  statements: number;
  /** Tables that it creates without checking whether they exist, and that it deletes. */
  creates: string[];
  drops: string[];
  /** Statements that change or delete what is in the database. */
  changes: number;
  /** Statements that are longer than Cloudflare takes. */
  long: number;
  /** Why it cannot be imported. */
  problems: string[];
}

/** What importing a chosen file with keys and values would do. */
export interface KvPlan {
  /** For `importPairs`. */
  id: string;
  file: string;
  size: number;
  /** Without those that have expired. */
  pairs: number;
  expired: number;
  /** How many of the keys exist and would get another value, and up to 100 of them. */
  replaces: number;
  existing: string[];
  /** The namespace has too many keys to look at all of them, so more than these may be replaced. */
  unsure?: boolean;
  problems: string[];
}

/** Data on its way from a database or namespace to a file, or back. */
export interface Move {
  id: string;
  kind: 'd1-export' | 'd1-import' | 'kv-export' | 'kv-import';
  place: DataPlace;
  /** Where the file is saved, or the name of the one that is imported. */
  file: string;
  state: 'active' | 'waiting' | 'done' | 'error' | 'cancelled';
  /** `work`: Cloudflare reads or writes the database, and does not tell for how long. */
  step?: 'work' | 'send' | 'save';
  /** Bytes of a database, or pairs of a namespace. */
  done: number;
  total?: number;
  /** Cloudflare is importing already. Nothing stops that. */
  fixed?: boolean;
  /** The last answer is missing, so the file, or the last pairs of it, may be imported although this failed. */
  unsure?: boolean;
  /** The database as it was right before the import, for Time Travel. */
  bookmark?: string;
  statements?: number;
  written?: number;
  /** Keys that Cloudflare did not take, and up to 100 of them. */
  failed?: { count: number; keys: string[] };
  /** Keys that were deleted or expired while the namespace was exported. */
  gone?: number;
  failure?: Pick<ApiResponse, 'status' | 'errors'>;
}

/** What a running Worker reports. Only the fields that the app shows are listed. */
export interface TailEvent {
  outcome?: string;
  eventTimestamp?: number;
  event?: { request?: { method?: string; url?: string }; response?: { status?: number }; cron?: string; queue?: string; [key: string]: unknown } | null;
  logs?: { level?: string; message?: unknown; timestamp?: number }[];
  exceptions?: { name?: string; message?: string; stack?: string }[];
}

/** One line that cloudflared writes into its log. */
export interface TunnelLine {
  time?: string;
  level?: string;
  message?: string;
  /** What it is about: cloudflared itself, or requests of one kind. */
  event?: string;
  fields?: Record<string, unknown>;
}

/** The live log of a tunnel, from one of the computers that run it. */
export interface TunnelWatch {
  tunnel: string;
  connector?: string;
  /** This level and everything more serious. */
  level: 'debug' | 'info' | 'warn' | 'error';
  /** Without it, everything. */
  events?: ('cloudflared' | 'http' | 'tcp' | 'udp')[];
}

/** Whose live log is read: a Worker by its name, the Functions of one deployment of a Pages project, or a tunnel. */
export type TailTarget = string | { project: string; deployment: string } | TunnelWatch;

export type TailMessage = { id: string } & ({ kind: 'event'; event: TailEvent } | { kind: 'lines'; lines: TunnelLine[] } | { kind: 'open' } | { kind: 'closed'; error?: string });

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

/** What Slopflare can watch while it runs. */
export type WatchKind = 'deploys' | 'alerts' | 'builds' | 'errors' | 'sites' | 'tunnels' | 'certificates' | 'nameservers' | 'renewals';

/** How the last look at one of them went. */
export interface WatchLook {
  /** When it ended. */
  at?: number;
  /** Names of what is wrong now. */
  wrong: string[];
  /** Why a part of it could not be read. The next look tries again. */
  error?: string;
  /** What the token may not read, by the name of the permission, with the words of Cloudflare. It is not asked again. */
  refused: { needs: string; said: string }[];
  /** There is something that the token may read. */
  some: boolean;
}

/** What Slopflare does while its window is closed or behind others. All of it is off until the person turns it on. */
export interface BackgroundState {
  /** Only an installed copy starts with Windows and shows notifications. */
  installed: boolean;
  /** Closing the window leaves the app in the tray. */
  tray: boolean;
  /** Starts with Windows, in the tray. */
  autostart: boolean;
  notify: Record<WatchKind, boolean>;
  /** Only for the login in use, and only after its first look. */
  looks: Partial<Record<WatchKind, WatchLook>>;
  /** What was told since the app started, newest first. Only for the login in use. */
  recent: Told[];
}

export interface Told { id: number; at: number; title: string; body: string }

/** A page of the app that something outside of the window leads to. */
export interface Target {
  account: string;
  /** The parts of its address. */
  page: string[];
}

export interface Bridge {
  auth: {
    /** Every page belongs to the login that was in use when it asked this first. Requests for another one are refused. */
    status(): Promise<AuthStatus>;
    /**
     * Checks a token, saves it and uses it. `renew` is the login that gets it in place of its old one.
     * `replace` means that the person agreed to lose the file with logins that cannot be read.
     * After this and `use`, the page is loaded again, so that nothing is left of the login before.
     */
    connect(token: string, options?: { name?: string; renew?: string; replace?: boolean }): Promise<AuthResult>;
    use(id: string): Promise<AuthResult>;
    /** Stops `connect` and `use` while they wait for Cloudflare. */
    cancel(): Promise<void>;
    rename(id: string, name: string): Promise<AuthStatus>;
    /** Names the login in use after its account, unless it has a name. */
    suggestName(name: string): Promise<AuthStatus>;
    /** Forgets a login. If it is the one in use, the page is loaded again. */
    remove(id: string): Promise<AuthStatus>;
    /** Asks Cloudflare whether the saved tokens still work, each with itself. */
    check(): Promise<AuthStatus>;
    running(): Promise<Running>;
    /** Tries once more to read the saved logins. If that works, the page is loaded again. */
    reload(): Promise<boolean>;
  };
  request<T = unknown>(req: ApiRequest): Promise<ApiResponse<T>>;
  /** A small picture from the public servers where Cloudflare delivers videos and pictures. Null if it is none. */
  picture(url: string): Promise<{ type: string; base64: string } | null>;
  /** Asks where to save, then streams the response there. Resolves to null if cancelled. */
  download(req: ApiRequest, suggestedName: string): Promise<{ ok: boolean; path?: string; error?: string } | null>;
  /** Asks for files and uploads them to R2. If there is something to decide first, for example about existing files, nothing is sent, and the plan is for `sendToR2`. The result is null if cancelled. */
  uploadToR2(target: UploadTarget): Promise<ApiResponse<{ plan?: BucketPlan; upload?: Upload } | null>>;
  /** Asks for a folder and looks into it, without sending anything. The result is null if cancelled. */
  chooseForR2(target: UploadTarget): Promise<ApiResponse<BucketPlan | null>>;
  /** The same for files and folders that were dropped on the window. Only those are accepted: a file that a page made itself has no place on the computer. */
  dropForR2(files: File[], target: UploadTarget): Promise<ApiResponse<BucketPlan>>;
  /** Uploads what one of these three has found. Resolves at the end. Existing files are replaced, or left as they are. */
  sendToR2(id: string, existing: 'replace' | 'keep'): Promise<Upload>;
  /** Files go to a bucket one batch after the other. A paused one makes place for the next. */
  pauseUpload(id: string): Promise<void>;
  resumeUpload(id: string): Promise<void>;
  /** Sends the files that are left of an upload to a bucket. */
  uploadAgain(id: string): Promise<Upload>;
  /** Parts of large files that never became a file, from this app or another. */
  unfinishedInR2(target: Omit<UploadTarget, 'prefix'>): Promise<ApiResponse<{ list: UnfinishedUpload[]; more: boolean }>>;
  clearUnfinished(target: Omit<UploadTarget, 'prefix'>, upload: Pick<UnfinishedUpload, 'key' | 'uploadId'>): Promise<ApiResponse<null>>;
  /** Asks where to save files, and looks what there is, without downloading anything. The result is null if cancelled. */
  chooseFromR2(choice: BucketChoice): Promise<ApiResponse<DownloadPlan | null>>;
  /** Downloads what `chooseFromR2` has found, one file after the other. */
  saveFromR2(id: string): Promise<Download>;
  saveAgain(id: string): Promise<Download>;
  cancelDownload(id: string): Promise<void>;
  onDownload(cb: (download: Download) => void): () => void;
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
  /** Files with the data of a database or namespace. All of them resolve at the end, and to null if the person chose no file. */
  data: {
    exportSql(place: DataPlace, choice: SqlChoice): Promise<Move | null>;
    /** Reads a file without sending anything. */
    chooseSql(place: DataPlace): Promise<ApiResponse<SqlPlan | null>>;
    /** `blind`: the person knows that Time Travel cannot undo it. Otherwise nothing is imported without a bookmark. */
    importSql(id: string, blind: boolean): Promise<Move>;
    /** The keys that begin with `prefix`. `total` is how many there are, if that is known. */
    exportPairs(place: DataPlace, prefix: string, total?: number): Promise<Move | null>;
    /** Reads a file and looks which of its keys exist, without changing anything. */
    choosePairs(place: DataPlace): Promise<ApiResponse<KvPlan | null>>;
    importPairs(id: string, existing: 'replace' | 'keep'): Promise<Move>;
    cancel(id: string): Promise<void>;
    onMove(cb: (move: Move) => void): () => void;
  };
  /** Asks where to save the text. Resolves to null if cancelled. */
  saveText(text: string, suggestedName: string): Promise<{ ok: boolean; path?: string; error?: string } | null>;
  tail: {
    /** Starts streaming the live logs of a Worker, a Pages deployment or a tunnel and resolves to an ID for `stop`. */
    start(accountId: string, target: TailTarget): Promise<{ id?: string; /** Cloudflare sends nothing after this time, without closing the stream. */ expiresAt?: string; error?: string; status?: number }>;
    stop(id: string): Promise<void>;
    onMessage(cb: (m: TailMessage) => void): () => void;
  };
  updates: {
    state(): Promise<UpdateState>;
    check(): Promise<UpdateState>;
    download(): Promise<UpdateState>;
    /** Closes the app, installs the new version and opens it. Resolves to false if the user keeps the app open for an upload. */
    install(): Promise<boolean>;
    setAuto(on: boolean): Promise<UpdateState>;
    onChange(cb: (state: UpdateState) => void): () => void;
  };
  /** The colour behind the page while a window opens or changes its size. */
  setDark(dark: boolean): Promise<void>;
  background: {
    state(): Promise<BackgroundState>;
    set(what: 'tray' | 'autostart' | WatchKind, on: boolean): Promise<BackgroundState>;
    onChange(cb: (state: BackgroundState) => void): () => void;
    /** Shows a notification to try it. Rejects if Windows does not show it. */
    test(): Promise<void>;
    /** Opens the page of something that was told. */
    openTold(id: number): Promise<void>;
    /** The page or the section of the settings that a notification or the tray asked for. Gives each of them once. */
    wantedPage(): Promise<Target | undefined>;
    wantedSettings(): Promise<string | undefined>;
    onWanted(cb: () => void): () => void;
    /** The person keeps the window open after all, because of something unsaved. */
    stay(): Promise<void>;
  };
  openExternal(url: string): Promise<void>;
  /** A secret stays out of the clipboard history of Windows. */
  copy(text: string, secret?: boolean): Promise<void>;
}
