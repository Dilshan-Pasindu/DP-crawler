import { createDashboardServer } from "./server.js";

const host = process.env.DPCRAWL_API_HOST ?? "127.0.0.1";
const port = Number(process.env.DPCRAWL_API_PORT ?? 4170);

const { app } = await createDashboardServer();
await app.listen({ host, port });
process.stdout.write(`DP Crawler Dashboard API listening at http://${host}:${port}\n`);
