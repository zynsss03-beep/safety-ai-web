// 데모 빌드 준비: backend/app 의 파이썬 소스를 public/demo/py 로 복사하고 목록(manifest.json)을 만든다.
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..", "..", "backend", "app");
const dst = join(here, "..", "public", "demo", "py");

rmSync(dst, { recursive: true, force: true });
mkdirSync(join(dst, "app"), { recursive: true });
const files = readdirSync(src).filter((f) => f.endsWith(".py"));
for (const f of files) cpSync(join(src, f), join(dst, "app", f));
writeFileSync(join(dst, "manifest.json"), JSON.stringify({ files: files.map((f) => "app/" + f) }, null, 2));
console.log("demo python files:", files.length);
