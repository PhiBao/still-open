import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "purge expired exercises and sessions",
  { hours: 1 },
  internal.cleanup.purgeExpired,
  {},
);

export default crons;
