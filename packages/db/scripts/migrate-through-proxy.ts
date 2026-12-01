// Applies drizzle/ migrations over DATABASE_URL, the connection the app uses.
// drizzle-kit migrate picks the Neon websocket driver when no `pg` package is
// installed, which cannot reach a plain Postgres; through the Neon HTTP proxy
// (a self-hosted server's db.localtest.me) this script can. Same migrations
// table as drizzle-kit, so the two are interchangeable.
import { join } from "node:path";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { dbWs } from "../src/client";

await migrate(dbWs, {
	migrationsFolder: join(import.meta.dir, "..", "drizzle"),
});
console.log("[migrate] migrations applied");
process.exit(0);
