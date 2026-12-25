/** Mesh nodes, which were called WARP Connector before. Cloudflare still uses the old name in its API. */
export interface MeshNode {
  id: string;
  name: string;
  status: 'inactive' | 'degraded' | 'healthy' | 'down';
  created_at?: string;
  conns_active_at?: string | null;
  conns_inactive_at?: string | null;
  metadata?: unknown;
}

export interface MeshHost {
  id: string;
  arch?: string;
  version?: string;
  run_at?: string;
  ha_status?: 'offline' | 'passive' | 'active';
  conns?: { id?: string; colo_name?: string; opened_at?: string; origin_ip?: string; client_version?: string }[] | null;
}

export type Linux = 'debian' | 'fedora';
export const LINUXES: [Linux, string][] = [['debian', 'Debian and Ubuntu'], ['fedora', 'Fedora and Red Hat']];

/** From Cloudflare's instructions for Mesh nodes. */
export const INSTALL: Record<Linux, string> = {
  debian: 'curl -fsSL https://pkg.cloudflareclient.com/pubkey.gpg | sudo gpg --yes --dearmor -o /usr/share/keyrings/cloudflare-warp-archive-keyring.gpg && echo "deb [signed-by=/usr/share/keyrings/cloudflare-warp-archive-keyring.gpg] https://pkg.cloudflareclient.com/ $(. /etc/os-release && echo $VERSION_CODENAME) main" | sudo tee /etc/apt/sources.list.d/cloudflare-client.list && sudo apt-get update -qq && sudo apt-get install -y -qq cloudflare-mesh',
  fedora: 'curl -fsSL https://pkg.cloudflareclient.com/cloudflare-warp-ascii.repo | sudo tee /etc/yum.repos.d/cloudflare-warp.repo && sudo dnf install -y cloudflare-mesh',
};
export const FORWARD = "printf 'net.ipv4.ip_forward = 1\\nnet.ipv6.conf.all.forwarding = 1\\nnet.ipv6.conf.all.accept_ra = 2\\n' | sudo tee /etc/sysctl.d/99-zzz-cloudflare-warp-connector.conf && sudo sysctl --system";
export const connectCommand = (token: string) => `sudo warp-cli --accept-tos connector new ${token} && sudo warp-cli --accept-tos connect`;

/** The token goes into a command that somebody runs as administrator, so nothing else may be in it. */
export function readToken(answer: unknown): string {
  if (typeof answer !== 'string' || !/^[\w+/=.-]{20,}$/.test(answer)) throw new Error('Cloudflare gave no usable token for this node. Try it again, or open the node in Cloudflare.');
  return answer;
}

export const nodeProblem = (name: string, others: { name: string }[]) => (!name.trim() ? 'Enter a name.' : others.some((n) => n.name.toLowerCase() === name.trim().toLowerCase()) ? `There is already a node with the name ${name.trim()}.` : null);

/** What the state of a node means for the devices that want to reach it. */
export const STATE: Record<MeshNode['status'], string> = { healthy: 'Connected', degraded: 'Connected, but not everything works', down: 'Not connected', inactive: 'Never connected' };
export const ROLE: Record<string, string> = { active: 'Handles the traffic', passive: 'Ready to take over', offline: 'Not reachable' };
