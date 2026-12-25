import { Activity, AppWindow, BadgeCheck, BellRing, BookSearch, Boxes, BrainCircuit, Building2, Cable, CircuitBoard, Clapperboard, Container, CreditCard, Database, FileClock, FileText, Gauge, Globe, HardDrive, House, Image, Import, KeyRound, Laptop, Layers, Link2, ListChecks, ListTree, LockKeyhole, Mail, MailWarning, MonitorCheck, Network, PanelsTopLeft, Phone, Radar, RadioTower, ReceiptText, Route, Router, ScanSearch, ScrollText, SearchCheck, Server, ShieldAlert, ShieldCheck, SlidersHorizontal, Sparkles, Split, Terminal, UserCheck, Users, Vault, Waypoints, Workflow, type LucideIcon } from 'lucide-react';

/** Colour of the header artwork. Each area of Cloudflare has its own. */
export type Tone = 'moss' | 'violet' | 'amber' | 'teal' | 'rose' | 'blue' | 'ember' | 'slate';

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
}

export interface NavGroup {
  id: string;
  label: string;
  tone: Tone;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  { id: 'home', label: 'Overview', tone: 'moss', items: [{ id: 'home', label: 'Overview', icon: House }] },
  { id: 'domains', label: 'Domains', tone: 'moss', items: [{ id: 'zones', label: 'Domains', icon: Globe }] },
  {
    id: 'compute', label: 'Compute', tone: 'violet',
    items: [
      { id: 'workers', label: 'Workers', icon: Workflow },
      { id: 'pages', label: 'Pages', icon: PanelsTopLeft },
      { id: 'queues', label: 'Queues', icon: Layers },
      { id: 'workflows', label: 'Workflows', icon: ListChecks },
      { id: 'durable-objects', label: 'Durable Objects', icon: CircuitBoard },
      { id: 'containers', label: 'Containers', icon: Container },
      { id: 'platforms', label: 'Platforms', icon: Building2 },
      { id: 'worker-domains', label: 'Custom domains', icon: Link2 },
      { id: 'email', label: 'Email sending', icon: Mail },
      { id: 'browser-run', label: 'Browser Run', icon: AppWindow },
    ],
  },
  {
    id: 'storage', label: 'Storage', tone: 'amber',
    items: [
      { id: 'r2', label: 'R2 buckets', icon: HardDrive },
      { id: 'kv', label: 'KV', icon: Boxes },
      { id: 'd1', label: 'D1 databases', icon: Database },
      { id: 'hyperdrive', label: 'Hyperdrive', icon: Gauge },
      { id: 'secrets', label: 'Secrets store', icon: Vault },
      { id: 'pipelines', label: 'Pipelines', icon: Waypoints },
      { id: 'migration', label: 'Data migration', icon: Import },
    ],
  },
  {
    id: 'ai', label: 'AI', tone: 'teal',
    items: [
      { id: 'ai', label: 'Workers AI', icon: Sparkles },
      { id: 'ai-gateway', label: 'AI Gateway', icon: Split },
      { id: 'vectorize', label: 'Vectorize', icon: BrainCircuit },
      { id: 'ai-search', label: 'AI Search', icon: SearchCheck },
      { id: 'fine-tunes', label: 'Fine-tuned models', icon: SlidersHorizontal },
      { id: 'to-markdown', label: 'Files to Markdown', icon: FileText },
    ],
  },
  {
    id: 'media', label: 'Media', tone: 'rose',
    items: [
      { id: 'images', label: 'Images', icon: Image },
      { id: 'stream', label: 'Stream', icon: Clapperboard },
      { id: 'realtime', label: 'Realtime', icon: Phone },
    ],
  },
  {
    id: 'zero-trust', label: 'Zero Trust', tone: 'blue',
    items: [
      { id: 'tunnels', label: 'Tunnels', icon: Cable },
      { id: 'mesh', label: 'Mesh nodes', icon: Server },
      { id: 'access', label: 'Access', icon: UserCheck },
      { id: 'gateway', label: 'Gateway', icon: RadioTower },
      { id: 'networks', label: 'Private networks', icon: Network },
      { id: 'devices', label: 'Devices', icon: Laptop },
      { id: 'device-tests', label: 'Device tests', icon: MonitorCheck },
      { id: 'dlp', label: 'Data loss prevention', icon: ScanSearch },
      { id: 'email-security', label: 'Email security', icon: MailWarning },
    ],
  },
  {
    id: 'security', label: 'Security', tone: 'ember',
    items: [
      { id: 'turnstile', label: 'Turnstile', icon: ShieldCheck },
      { id: 'firewall', label: 'IP rules and lists', icon: LockKeyhole },
      { id: 'insights', label: 'Insights', icon: ShieldAlert },
      { id: 'brand', label: 'Brand protection', icon: BadgeCheck },
      { id: 'load-balancing', label: 'Load balancing', icon: Route },
      { id: 'trace', label: 'Trace', icon: ListTree },
      { id: 'url-scanner', label: 'URL Scanner', icon: Radar },
      { id: 'lookup', label: 'Domain and IP lookup', icon: BookSearch },
    ],
  },
  {
    id: 'account', label: 'Account', tone: 'slate',
    items: [
      { id: 'members', label: 'Members', icon: Users },
      { id: 'audit', label: 'Audit log', icon: FileClock },
      { id: 'notifications', label: 'Notifications', icon: BellRing },
      { id: 'tokens', label: 'API tokens', icon: KeyRound },
      { id: 'billing', label: 'Billing', icon: CreditCard },
      { id: 'registrar', label: 'Registrar', icon: ReceiptText },
      { id: 'network', label: 'Network', icon: Router },
      { id: 'web-analytics', label: 'Web Analytics', icon: Activity },
      { id: 'logpush', label: 'Logpush', icon: ScrollText },
      { id: 'api', label: 'API explorer', icon: Terminal },
    ],
  },
];

export const groupOf = (page: string) => NAV.find((g) => g.items.some((i) => i.id === page)) ?? NAV[0];
export const itemOf = (page: string) => NAV.flatMap((g) => g.items).find((i) => i.id === page);
