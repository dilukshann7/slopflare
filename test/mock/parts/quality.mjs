// Answers for generic products that test/mock/resources.mjs cannot derive from their definition.
import { ROLES } from '../seeds.mjs';

const ALERTS = {
  'SSL/TLS': [{ type: 'universal_ssl_event_type', display_name: 'Universal SSL alert', description: 'A certificate is issued, renewed or fails.', filter_options: [] }],
  'Load Balancing': [{ type: 'load_balancing_health_alert', display_name: 'Pool health alert', description: 'The health of a pool or server changes.', filter_options: [{ ComparisonOperator: '==', Key: 'pool_id', Optional: true }] }],
  'DDoS Protection': [{ type: 'dos_attack_l7', display_name: 'HTTP DDoS attack alert', description: 'An attack on your websites was stopped.', filter_options: [] }],
  Billing: [{ type: 'billing_usage_alert', display_name: 'Usage based billing', description: 'Usage of a product goes above a limit.', filter_options: [{ ComparisonOperator: '==', Key: 'product', Optional: false }] }],
  Account: [{ type: 'weekly_account_overview', display_name: 'Weekly summary', description: 'What changed in the account during the week.', filter_options: [] }],
};

export default async function ({ is, A, body, db, ok, paged, daysAgo }) {
  let m;
  if (is(`GET ${A}/roles`)) { paged(ROLES); return true; }
  if (is(`GET ${A}/alerting/v3/available_alerts`)) { ok(ALERTS); return true; }
  // Entries of a Gateway list are changed through the list itself.
  if ((body?.append || body?.remove) && (m = is(`PATCH ${A}/gateway/lists/([\\w-]+)`))) {
    const path = `gateway/lists/${m[2]}/items`, gone = body.remove ?? [];
    db.products.set(path, [...(body.append ?? []).map((entry) => ({ ...entry, created_at: daysAgo(0) })), ...(db.products.get(path) ?? []).filter((entry) => !gone.includes(entry.value))]);
    ok(db.products.get('gateway/lists').find((list) => list.id === m[2]));
    return true;
  }
  return false;
}
