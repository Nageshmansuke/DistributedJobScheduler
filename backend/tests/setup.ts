import { config } from "dotenv";

config({ path: ".env", quiet: true });
config({ path: "../.env", quiet: true });

process.env.NODE_ENV = "test";
process.env.BCRYPT_ROUNDS = "4";
process.env.LOG_LEVEL = "silent";
// Tests must not call a live model even if the developer has AI_* in .env.
process.env.AI_API_KEY = "";
process.env.AI_PROVIDER = "";
