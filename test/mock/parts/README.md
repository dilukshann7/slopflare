Each file here answers the API calls of one custom page. It exports

    export default async function ({ is, A, Z, path, q, body, raw, headers, method, db, ok, fail, paged, bytes, send, res, hex, daysAgo }) {
      let m;
      if ((m = is(`GET ${A}/things/(\\w+)`))) { ok({ id: m[2] }); return true; }   // m[1] is the account
      return false;
    }

It runs before the built-in routes and returns true once it has answered. Keep state in `db`.

A file may also export `upgrade(req, socket, db)` to accept WebSocket connections, and `graphql(query, variables, db)`, which returns the `data` of a GraphQL answer or undefined.
