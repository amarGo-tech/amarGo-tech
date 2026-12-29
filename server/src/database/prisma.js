import "../config/env.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

let prismaClient;
let replicaClient;

function createPrismaClient(connectionString = process.env.DATABASE_URL) {

  if (!connectionString) {
    throw new Error("DATABASE_URL is required before running database queries");
  }

  const adapter = new PrismaPg({
    connectionString,
    ssl: new URL(connectionString).searchParams.get("sslmode") === "disable"
      ? false
      : { rejectUnauthorized: false },
  });

  return new PrismaClient({ adapter });
}

export function getPrisma() {
  prismaClient ??= createPrismaClient();
  return prismaClient;
}

// Reads that may lag a few seconds behind go to DATABASE_REPLICA_URL when it is
// set, and to the primary database otherwise.
export function getReadPrisma() {
  const replicaUrl = process.env.DATABASE_REPLICA_URL?.trim();
  if (!replicaUrl) return getPrisma();
  replicaClient ??= createPrismaClient(replicaUrl);
  return replicaClient;
}

export async function disconnectPrisma() {
  await Promise.all([prismaClient?.$disconnect(), replicaClient?.$disconnect()]);
}

export const prisma = new Proxy(
  {},
  {
    get(_target, property) {
      return getPrisma()[property];
    },
  },
);

export const readPrisma = new Proxy({}, { get: (_target, property) => getReadPrisma()[property] });
