import { runAdmin } from "./admin.js";

process.exitCode = runAdmin(process.argv.slice(2), process.env, {
  out: (line) => console.log(line),
  err: (line) => console.error(line),
});
