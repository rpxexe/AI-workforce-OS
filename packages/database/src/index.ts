import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/client.ts";

export * from "./generated/client.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not set (copy .env.example to .env)");

// pg's default of 10 queued each call's turn behind the others at 200 calls (1.2 s); 30 took it to 0.2 s (pnpm load:voice).
// Opened on demand, so idle processes hold few. Per process: keep instances x max under the database's connection limit.
const max = Number(process.env.DATABASE_POOL_MAX) || 30;
export const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString, max }) });
