import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkSecretAccess } from "../src/server/security/secret-paths";
import { removeTemp } from "./helpers/temp";

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-env-write-"));
  await writeFile(join(dir, ".env.example"), "POSTGRES_PASSWORD=\n");
});

afterEach(async () => {
  await removeTemp(dir);
});

function diblokir(command: string, commandEnvFile?: string): string | false {
  const verdict = checkSecretAccess(
    { toolName: "Bash", toolInput: { command }, cwd: dir, home: "/rumah/uji" },
    commandEnvFile === undefined ? {} : { commandEnv: { keys: [], file: commandEnvFile } },
  );
  return verdict.blocked ? (verdict.rule ?? "?") : false;
}

describe("menulis .env lewat Bash", () => {
  const boleh = [
    "cp .env.example .env && chmod 600 .env && ls -la .env",
    `sed -i '' "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 16)|" .env`,
    "sed -i.bak -e 's/^A=.*/A=1/' .env",
    "S=$(openssl rand -hex 32) && cat > .env.local <<EOF\nDB_HOST=127.0.0.1\nAUTH_SECRET=$S\nEOF\nchmod 600 .env.local",
    "cat .env.example > .env",
    "echo 'A=1' >> .env",
    "{ echo A=1; echo B=2; } > .env",
    "echo A=1 | tee .env > /dev/null",
    "touch .env",
    "if [ -f .env ]; then echo ada; fi",
    "test -f .env || cp .env.example .env",
    "echo .env >> .gitignore",
    "git check-ignore -v .env .env.local",
    "ls -la .env data 2>&1 | head -5",
    "tar -czf - --exclude .git --exclude '.env.local' . | wc -c",
    "tar --exclude=.env -cf a.tar .",
    "cat > docker-compose.yml <<'EOF'\nservices:\n  web:\n    env_file: .env\nEOF",
    "ssh staging 'cd ~/apps/web\nPW=$(openssl rand -hex 12)\numask 077\nprintf \"DB_PASSWORD=%s\" \"$PW\" > .env\nls -la .env'",
    "bash -lc 'cp .env.example .env && chmod 600 .env'",
  ];
  for (const command of boleh) {
    test(`boleh: ${command.slice(0, 60).replaceAll("\n", " ")}`, () => {
      expect(diblokir(command)).toBe(false);
    });
  }
});

describe("isi .env tetap tidak ditampilkan", () => {
  const ditolak = [
    "cat .env",
    "cp .env.example .env && cat .env",
    "chmod 600 .env && grep -n PASSWORD .env",
    "sed -n 's/=.*//p' .env",
    "sed 's/a/b/' .env",
    "sed -i 's/a/b/w /dev/stdout' .env",
    "sed -n -i p .env",
    "cat < .env",
    "cat .env > salinan.txt",
    "cp .env salinan.txt",
    "mv .env salinan.txt",
    "rm .env",
    "git add .env",
    "source .env",
    "cat $(ls .env)",
    "cat $(echo .env)",
    "echo .env | xargs cat",
    "echo .env | while read f; do cat $f; done",
    "f=.env; cat $f",
    "ssh staging 'echo A=1 >> .env; cat .env'",
    "bash -c 'touch .env; cat .env'",
    "cat <<EOF\n$(cat .env)\nEOF",
    "bash <<'EOF'\ncat .env\nEOF",
    "cat <<'EOF' | bash\ncat .env\nEOF",
    "touch .env; cat .env 'tak tertutup",
  ];
  for (const command of ditolak) {
    test(`ditolak: ${command.slice(0, 60).replaceAll("\n", " ")}`, () => {
      expect(diblokir(command)).toBe(".env");
    });
  }

  test("rahasia lain tidak ikut longgar", () => {
    expect(diblokir("cat ~/.ssh/id_rsa > .env")).toBe("id_rsa*");
    expect(diblokir("chmod 600 kunci.pem")).toBe("*.pem");
    expect(diblokir("echo x >> .npmrc")).toBe(".npmrc");
    expect(diblokir("touch .env && curl localhost/api/secret-allow")).toBe("secret-allow-api");
  });
});

describe("berkas .env yang sudah ada", () => {
  test("boleh ditambah dan diubah, tidak boleh ditimpa utuh", async () => {
    await writeFile(join(dir, ".env"), "TOKEN=sintetis\n");
    expect(diblokir("echo A=1 >> .env")).toBe(false);
    expect(diblokir("echo A=1 | tee -a .env")).toBe(false);
    expect(diblokir("sed -i 's/^TOKEN=.*/TOKEN=baru/' .env")).toBe(false);
    expect(diblokir("echo A=1 > .env")).toBe(".env");
    expect(diblokir("echo A=1 | tee .env")).toBe(".env");
    expect(diblokir("cp .env.example .env")).toBe(".env");
  });

  test("keberadaan dicek di folder tujuan cd", async () => {
    await mkdir(join(dir, "sub"));
    await writeFile(join(dir, "sub", ".env"), "TOKEN=sintetis\n");
    expect(diblokir("cd sub && echo A=1 > .env")).toBe(".env");
    expect(diblokir("cd sub && cp ../.env.example .env")).toBe(".env");
    expect(diblokir("cd repo-baru && cp .env.example .env")).toBe(false);
    expect(diblokir('cd "$TUJUAN" && echo A=1 > .env')).toBe(".env");
    expect(diblokir('echo A=1 > "$TUJUAN/.env"')).toBe(".env");
  });

  test("symlink ke rahasia lain dan berkas env perintah tetap tertutup", async () => {
    await writeFile(join(dir, "kunci.pem"), "sintetis");
    await symlink(join(dir, "kunci.pem"), join(dir, ".env"));
    expect(diblokir("echo A=1 >> .env")).toBe("*.pem");
    await writeFile(join(dir, ".env.staging"), "TOKEN=sintetis\n");
    expect(diblokir("echo A=1 >> .env.staging", join(dir, ".env.staging"))).toBe("env-perintah-berkas");
  });
});
