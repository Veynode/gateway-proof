/**
 * Whether what Veynode has released keeps a gateway out: `bun check.ts`. Nothing here is taken from this repository, only
 * from what everybody gets: npm, the public source and app.veynode.com.
 *
 * 1. The program: which commit npm's newest version was built from, by its signed provenance.
 * 2. The attacks: the test of that commit, in which a hostile gateway tries what it can.
 * 3. The page: whether each file at app.veynode.com is the one that its source builds.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

const REPO = "Veynode/veynode";
const PACKAGE = "@veynode/cli";
const LIVE = "https://app.veynode.com";
const TEST = "apps/node/src/main/hostile-gateway.test.ts";
const AT_ONCE = 8;
const TRIES = 3;
const work = resolve(import.meta.dir, "work");

/** What came of one part. Neither good nor bad is `undefined`: it could not be found out. */
type Outcome = { good: boolean | undefined; words: string };

/** Without the token of GitHub: what runs here is a whole program with its packages. */
const { GH_TOKEN: token, GITHUB_TOKEN: _, ...env } = process.env;

async function run(cwd: string, ...command: string[]) {
  const child = Bun.spawn(command, { cwd, env, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, out, all: out + err };
}

async function mustRun(cwd: string, ...command: string[]) {
  const { code, out, all } = await run(cwd, ...command);
  if (code !== 0) throw new Error(`${command.join(" ")} ended with ${code}\n${all.slice(-3000)}`);
  return out;
}

/** What an address answers. One that is busy, or keeps programs out, is asked again, and then says nothing about the file. */
async function ask(url: string, headers: Record<string, string> = {}): Promise<Response> {
  for (let tried = 1; ; tried += 1) {
    const answer = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) }).catch((error: Error) => error);
    if (answer instanceof Response && answer.status < 500 && answer.status !== 429 && answer.status !== 403) return answer;
    if (tried === TRIES) throw new Error(`${url}: ${answer instanceof Response ? answer.status : answer.message}`);
    await Bun.sleep(tried * 3000);
  }
}

const commitOf = (sha: string) => `[\`${sha.slice(0, 8)}\`](https://github.com/${REPO}/commit/${sha})`;

/** The newest version, and the commit that it was built from. npm checks the signatures itself. */
async function released() {
  const folder = join(work, "npm");
  mkdirSync(folder);
  writeFileSync(join(folder, "package.json"), "{}");
  await mustRun(folder, "npm", "install", "--ignore-scripts", "--no-fund", "--no-audit", `${PACKAGE}@latest`);
  const { version } = await Bun.file(join(folder, "node_modules", PACKAGE, "package.json")).json();
  await mustRun(folder, "npm", "audit", "signatures");

  const answer = await ask(`https://registry.npmjs.org/-/npm/v1/attestations/${PACKAGE.replace("/", "%2f")}@${version}`);
  const { attestations } = await answer.json();
  const provenance = attestations?.find((one: any) => one.predicateType === "https://slsa.dev/provenance/v1");
  if (!provenance) throw new Error(`${PACKAGE}@${version} has no provenance`);
  const statement = JSON.parse(Buffer.from(provenance.bundle.dsseEnvelope.payload, "base64").toString());
  const source = statement.predicate.buildDefinition.resolvedDependencies[0];
  if (!source.uri.startsWith(`git+https://github.com/${REPO}@`)) throw new Error(`Built from ${source.uri}`);
  return { version: String(version), commit: String(source.digest.gitCommit) };
}

/** The commit that the page last went out from: GitHub keeps a public list of the releases, with what each had in it. */
async function live(): Promise<string> {
  const answer = await ask(
    `https://api.github.com/repos/${REPO}/actions/workflows/release.yml/runs?status=success&per_page=100`,
    token ? { authorization: `Bearer ${token}` } : {},
  );
  const { workflow_runs: runs } = await answer.json();
  const last = runs?.find(({ display_title: title }: { display_title: string }) => {
    const [, whom, what] = /^(.*): (.*)$/.exec(title) ?? [];
    return whom && !/^(Only try|Prepare)/.test(whom) && what?.split(" ").includes("app");
  });
  if (!last) throw new Error("No release of the page is in the list");
  return last.head_sha;
}

const sources = new Map<string, Promise<string>>();

/** The source of a commit with its packages. Git itself sees to it that it is that one. */
function sourceOf(commit: string): Promise<string> {
  const get = async () => {
    const folder = join(work, commit);
    mkdirSync(folder);
    await mustRun(folder, "git", "init", "-q");
    await mustRun(folder, "git", "fetch", "-q", "--depth=1", `https://github.com/${REPO}`, commit);
    await mustRun(folder, "git", "checkout", "-q", "FETCH_HEAD");
    await mustRun(folder, process.execPath, "install", "--frozen-lockfile");
    return folder;
  };
  const source = sources.get(commit) ?? get();
  sources.set(commit, source);
  return source;
}

async function attacks({ version, commit }: { version: string; commit: string }): Promise<Outcome> {
  const folder = await sourceOf(commit);
  if (!existsSync(join(folder, TEST))) return { good: false, words: `${version} has no such test` };
  const { code, all } = await run(folder, process.execPath, "test", "--timeout=60000", TEST);
  const count = (what: string) => Number(new RegExp(`^\\s*(\\d+) ${what}$`, "m").exec(all)?.[1] ?? 0);
  const [passed, failed] = [count("pass"), count("fail")];
  const good = code === 0 && passed > 0 && failed === 0;
  if (!good) console.error(all.slice(-6000));
  return { good, words: `${passed} of ${passed + failed} tests pass` };
}

/** Each page says when it was built. All else in it counts. */
const withoutTime = (name: string, bytes: Uint8Array) =>
  name.endsWith(".html") ? Buffer.from(Buffer.from(bytes).toString().replaceAll(/\bu:\d{13}\b/g, "u:0")) : Buffer.from(bytes);

async function isSame(folder: string, name: string): Promise<boolean> {
  const path = name.split(sep).join("/").replace(/(^|\/)index\.html$|\.html$/, "$1");
  const answer = await ask(`${LIVE}/${path}`);
  const [here, there] = [await Bun.file(join(folder, name)).bytes(), await answer.bytes()];
  return withoutTime(name, here).equals(withoutTime(name, there));
}

async function page(commit: string): Promise<Outcome> {
  const web = join(await sourceOf(commit), "apps/web");
  await mustRun(web, process.execPath, "run", "build:hosted");
  const folder = join(web, "dist/app/client");
  // `_headers` is for Cloudflare, which hands it out to nobody.
  const names = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter(
    (name) => name !== "_headers" && statSync(join(folder, name)).isFile(),
  );
  const others: string[] = [];
  const left = [...names];
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let name = left.pop(); name !== undefined; name = left.pop())
        if (!(await isSame(folder, name))) others.push(name);
    }),
  );
  if (others.length > 0) {
    // Another one may have gone out while this one was built.
    const now = await live();
    if (now !== commit) return page(now);
    console.error(`Not as in the source:\n${others.toSorted().join("\n")}`);
  }
  return {
    good: names.length > 0 && others.length === 0,
    words: `${names.length - others.length} of ${names.length} files are those of ${commitOf(commit)}`,
  };
}

const orUnclear = (outcome: Promise<Outcome>): Promise<Outcome> =>
  outcome.catch((error: Error) => {
    console.error(error.message);
    return { good: undefined, words: "could not be checked" };
  });

rmSync(work, { recursive: true, force: true });
mkdirSync(work);
const program = released();
const outcomes = await Promise.all([
  orUnclear(program.then(({ version, commit }) => ({ good: true, words: `${version}, built from ${commitOf(commit)}` }))),
  orUnclear(program.then(attacks)),
  orUnclear(live().then(page)),
]);
rmSync(work, { recursive: true, force: true });

const mark = ({ good }: Outcome) => (good === undefined ? "❔" : good ? "✅" : "❌");
const row = `| ${new Date().toISOString().slice(0, 10)} | ${outcomes.map((one) => `${mark(one)} ${one.words}`).join(" | ")} |`;
console.log(row);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `row=${row}\n`);
if (outcomes.some(({ good }) => !good)) process.exitCode = 1;
