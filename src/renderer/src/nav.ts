import { Activity, AppWindow, Bot, AudioWaveform, BadgeCheck, BellRing, BookSearch, Boxes, BrainCircuit, Building2, Cable, CircuitBoard, Clapperboard, Container, CreditCard, Database, FileClock, FileText, Gauge, Globe, HardDrive, House, Image, Import, KeyRound, Laptop, Layers, Link2, ListChecks, ListTree, LockKeyhole, Mail, MailWarning, MonitorCheck, Network, PanelsTopLeft, Phone, Radar, RadioTower, ReceiptText, Route, Router, ScanSearch, ScrollText, SearchCheck, Server, Settings2, ShieldAlert, ShieldCheck, ShieldEllipsis, SlidersHorizontal, Sparkles, Split, Terminal, UserCheck, Users, Vault, Waypoints, Workflow, Wrench, type LucideIcon } from 'lucide-react';

/** Colour of the header artwork. Each area of Cloudflare has its own. */
export type Tone = 'moss' | 'violet' | 'amber' | 'teal' | 'rose' | 'blue' | 'ember' | 'slate';

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Stands below the name at the top of its page, unless the page says something of its own. */
  about?: string;
}

export interface NavGroup {
  id: string;
  label: string;
  tone: Tone;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  { id: 'home', label: 'Overview', tone: 'moss', items: [{ id: 'home', label: 'Overview', icon: House }] },
  { id: 'domains', label: 'Domains', tone: 'moss', items: [{ id: 'zones', label: 'Domains', icon: Globe, about: 'Everything that Cloudflare does for your websites.' }] },
  {
    id: 'compute', label: 'Compute', tone: 'violet',
    items: [
      { id: 'workers', label: 'Workers', icon: Workflow, about: 'Code that runs on Cloudflare’s network.' },
      { id: 'pages', label: 'Pages', icon: PanelsTopLeft, about: 'Websites that are built from Git or uploaded from a folder.' },
      { id: 'observability', label: 'Observability', icon: AudioWaveform, about: 'What your Workers did, what went wrong, and where the time went.' },
      { id: 'queues', label: 'Queues', icon: Layers, about: 'Messages that one Worker leaves for another.' },
      { id: 'workflows', label: 'Workflows', icon: ListChecks, about: 'Work in several steps that goes on after an error or a pause.' },
      { id: 'durable-objects', label: 'Durable Objects', icon: CircuitBoard, about: 'Workers that keep their own data and connections.' },
      { id: 'containers', label: 'Containers', icon: Container, about: 'Programs in a container that Workers start when they need them.' },
      { id: 'platforms', label: 'Platforms', icon: Building2, about: 'Workers that your own customers upload.' },
      { id: 'worker-domains', label: 'Custom domains', icon: Link2, about: 'Addresses that lead straight to a Worker.' },
      { id: 'email', label: 'Email sending', icon: Mail, about: 'Mail that your account sends.' },
      { id: 'browser-run', label: 'Browser Run', icon: AppWindow, about: 'Browsers at Cloudflare that open pages, read websites and work for your programs.' },
    ],
  },
  {
    id: 'storage', label: 'Storage', tone: 'amber',
    items: [
      { id: 'r2', label: 'R2 buckets', icon: HardDrive, about: 'Files without a fee for downloads.' },
      { id: 'kv', label: 'KV', icon: Boxes, about: 'Small values that are read all over the world.' },
      { id: 'd1', label: 'D1 databases', icon: Database, about: 'SQL databases for Workers.' },
      { id: 'hyperdrive', label: 'Hyperdrive', icon: Gauge, about: 'Fast connections from Workers to a database elsewhere.' },
      { id: 'secrets', label: 'Secrets store', icon: Vault, about: 'Secrets that several Workers share.' },
      { id: 'pipelines', label: 'Pipelines', icon: Waypoints, about: 'Events that are collected and written to R2.' },
      { id: 'migration', label: 'Data migration', icon: Import },
    ],
  },
  {
    id: 'ai', label: 'AI', tone: 'teal',
    items: [
      { id: 'ai', label: 'Workers AI', icon: Sparkles },
      { id: 'ai-gateway', label: 'AI Gateway', icon: Split, about: 'Watch, cache and limit what your apps ask AI providers.' },
      { id: 'agents', label: 'Agents', icon: Bot, about: 'What your AI agents did, what they said, and how many tokens they used.' },
      { id: 'mcp', label: 'MCP portals', icon: Wrench, about: 'Tools for the AI programs of your people, behind one address and one sign-in.' },
      { id: 'vectorize', label: 'Vectorize', icon: BrainCircuit, about: 'Indexes that find similar things.' },
      { id: 'ai-search', label: 'AI Search', icon: SearchCheck, about: 'Answers from your own documents.' },
      { id: 'fine-tunes', label: 'Fine-tuned models', icon: SlidersHorizontal },
      { id: 'to-markdown', label: 'Files to Markdown', icon: FileText },
    ],
  },
  {
    id: 'media', label: 'Media', tone: 'rose',
    items: [
      { id: 'images', label: 'Images', icon: Image, about: 'Pictures that are stored and resized for you.' },
      { id: 'stream', label: 'Stream', icon: Clapperboard, about: 'Videos and live streams.' },
      { id: 'realtime', label: 'Realtime', icon: Phone, about: 'Audio, video and data between people.' },
    ],
  },
  {
    id: 'zero-trust', label: 'Zero Trust', tone: 'blue',
    items: [
      { id: 'zero-trust', label: 'Overview', icon: ShieldEllipsis, about: 'Who came in, what was kept out, and what needs a look.' },
      { id: 'tunnels', label: 'Tunnels', icon: Cable },
      { id: 'mesh', label: 'Mesh nodes', icon: Server },
      { id: 'access', label: 'Access', icon: UserCheck, about: 'Who may open your apps.' },
      { id: 'gateway', label: 'Gateway', icon: RadioTower, about: 'What your people may reach on the internet.' },
      { id: 'networks', label: 'Private networks', icon: Network, about: 'Networks behind your tunnels.' },
      { id: 'devices', label: 'Devices', icon: Laptop, about: 'Computers and phones that use the Cloudflare client.' },
      { id: 'device-tests', label: 'Device tests', icon: MonitorCheck, about: 'How well your people’s devices reach what they need.' },
      { id: 'dlp', label: 'Data loss prevention', icon: ScanSearch, about: 'Finds confidential data on its way out.' },
      { id: 'email-security', label: 'Email security', icon: MailWarning },
    ],
  },
  {
    id: 'security', label: 'Security', tone: 'ember',
    items: [
      { id: 'turnstile', label: 'Turnstile', icon: ShieldCheck, about: 'Keeps bots away from forms, without puzzles.' },
      { id: 'firewall', label: 'IP rules and lists', icon: LockKeyhole, about: 'Rules and lists for all of your domains.' },
      { id: 'insights', label: 'Insights', icon: ShieldAlert, about: 'What Cloudflare advises you to look at.' },
      { id: 'brand', label: 'Brand protection', icon: BadgeCheck, about: 'Domains that pretend to be yours.' },
      { id: 'load-balancing', label: 'Load balancing', icon: Route, about: 'Servers that share the traffic, and how their health is checked.' },
      { id: 'trace', label: 'Trace', icon: ListTree },
      { id: 'url-scanner', label: 'URL Scanner', icon: Radar },
      { id: 'lookup', label: 'Domain and IP lookup', icon: BookSearch },
    ],
  },
  {
    id: 'account', label: 'Account', tone: 'slate',
    items: [
      { id: 'members', label: 'Members', icon: Users, about: 'People who can open this account.' },
      { id: 'audit', label: 'Audit log', icon: FileClock },
      { id: 'notifications', label: 'Notifications', icon: BellRing, about: 'What Cloudflare tells you about, and where.' },
      { id: 'tokens', label: 'API tokens', icon: KeyRound, about: 'Keys that programs use instead of a password.' },
      { id: 'billing', label: 'Billing', icon: CreditCard, about: 'What you pay for, and how much of it you use.' },
      { id: 'account', label: 'Account settings', icon: Settings2, about: 'The name and the safety of this account, and your own profile.' },
      { id: 'registrar', label: 'Registrar', icon: ReceiptText, about: 'Domains that you registered with Cloudflare.' },
      { id: 'network', label: 'Network', icon: Router, about: 'Connections and addresses of whole networks.' },
      { id: 'web-analytics', label: 'Web Analytics', icon: Activity, about: 'Visitors of your websites, measured without cookies.' },
      { id: 'logpush', label: 'Logpush', icon: ScrollText, about: 'Sends logs to a place of your own.' },
      { id: 'api', label: 'API explorer', icon: Terminal },
    ],
  },
];

export const groupOf = (page: string) => NAV.find((g) => g.items.some((i) => i.id === page)) ?? NAV[0];
export const itemOf = (page: string) => NAV.flatMap((g) => g.items).find((i) => i.id === page);
