import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Git, ITEM_TRAILER, STEP_TRAILER } from "../src/tools/git.ts";
import { run } from "../src/tools/exec.ts";

const GIT_BIN = "/usr/bin/git";
const scratchRoot = join(import.meta.dirname, "..", ".test-scratch");
const author = { name: "night-shift-crew", email: "night-shift-crew@users.noreply.github.com" };

/** A throw-away setup: a bare origin.git and a working clone with one commit on main pushed to origin. */
async function setup(n: number): Promise<{ dir: string; origin: string; clone: string; git: Git }> {
  const dir = join(scratchRoot, `git-${n}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const origin = join(dir, "origin.git");
  const clone = join(dir, "clone");
  const git = (cwd: string) => new Git({ bin: GIT_BIN, cwd, author });
  const raw = (cwd: string, ...args: readonly string[]) => execFileSync(GIT_BIN, args, { cwd, stdio: "pipe" });

  raw(dir, "init", "--bare", "-b", "main", "origin.git");
  raw(dir, "clone", "origin.git", "clone");
  raw(clone, "config", "user.name", author.name);
  raw(clone, "config", "user.email", author.email);
  writeFileSync(join(clone, "README.md"), "# patient\n");
  raw(clone, "add", "README.md");
  raw(clone, "commit", "--quiet", "-m", "initial commit");
  raw(clone, "push", "--quiet", "origin", "main:main");

  return { dir, origin, clone, git: git(clone) };
}

test("commitAll writes the trailers and findStepCommit finds the commit by step key", async () => {
  const { clone, git } = await setup(1);
  writeFileSync(join(clone, "fix.ts"), "export const ok = true;\n");
  const sha = await git.commitAll("fix: seed the bug", { [STEP_TRAILER]: "fix-seed", [ITEM_TRAILER]: "PROJ-1" });

  const message = execFileSync(GIT_BIN, ["log", "-1", "--format=%B"], { cwd: clone, stdio: "pipe" }).toString();
  assert.match(message, /^fix: seed the bug$/m);
  assert.ok(message.includes(`${STEP_TRAILER}: fix-seed`), "the step trailer is written");
  assert.ok(message.includes(`${ITEM_TRAILER}: PROJ-1`), "the item trailer is written");

  assert.equal(await git.findStepCommit("main", "fix-seed"), sha);
  assert.equal(await git.findStepCommit("main", "never-used"), undefined);
});

test("clearStaleLocks removes the locks a killed git run left and never follows a linked directory", async () => {
  const { dir, clone, git } = await setup(6);
  const gitDir = join(clone, ".git");
  mkdirSync(join(gitDir, "refs", "heads", "nightshift"), { recursive: true });
  writeFileSync(join(gitDir, "index.lock"), "");
  writeFileSync(join(gitDir, "refs", "heads", "nightshift", "x.lock"), "");
  // A directory outside the repo, linked in as refs/heads/linked: its a.lock must survive.
  const outside = join(dir, "outside");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "a.lock"), "");
  symlinkSync(outside, join(gitDir, "refs", "heads", "linked"), "dir");

  await assert.rejects(git.exec(["reset", "--hard", "--quiet"]), /index\.lock/);
  assert.deepEqual(await git.clearStaleLocks(), ["index.lock", "refs/heads/nightshift/x.lock"]);
  await git.exec(["reset", "--hard", "--quiet"]);
  assert.deepEqual(await git.clearStaleLocks(), []);
  assert.ok(existsSync(join(outside, "a.lock")), "the lock inside the linked directory was not removed");
});

test("cleanWorkTree removes an uncommitted change and an untracked file but keeps an ignored file", async () => {
  const { clone, git } = await setup(2);
  writeFileSync(join(clone, ".gitignore"), "ignored.txt\n");
  await git.commitAll("chore: ignore build output", {});
  writeFileSync(join(clone, "README.md"), "# patient, dirtied\n");
  writeFileSync(join(clone, "untracked.txt"), "leftover\n");
  writeFileSync(join(clone, "ignored.txt"), "build output\n");
  assert.equal(await git.isDirty(), true);

  await git.cleanWorkTree();

  assert.equal(execFileSync(GIT_BIN, ["status", "--porcelain"], { cwd: clone, stdio: "pipe" }).toString(), "", "the tree is clean again");
  assert.equal(execFileSync(GIT_BIN, ["log", "-1", "--format=%s"], { cwd: clone, stdio: "pipe" }).toString().trim(), "chore: ignore build output");
  assert.ok(execFileSync(GIT_BIN, ["check-ignore", "ignored.txt"], { cwd: clone, stdio: "pipe" }).toString().includes("ignored.txt"), "ignored.txt stays ignored");
});

test("isAncestor orders commits and branchExists knows created branches", async () => {
  const { clone, git } = await setup(3);
  const first = await git.head("main");
  writeFileSync(join(clone, "second.txt"), "second\n");
  const second = await git.commitAll("feat: second commit", {});

  assert.equal(await git.isAncestor(first, second), true, "the earlier commit is an ancestor of the later one");
  assert.equal(await git.isAncestor(second, first), false, "not the other way round");

  assert.equal(await git.branchExists("feature/x"), false);
  await git.createBranch("feature/x", "main");
  assert.equal(await git.branchExists("feature/x"), true);
  assert.equal(await git.branchExists("no-such-branch"), false);
});

test("push is safe to repeat: pushing main twice leaves origin/main unchanged", async () => {
  const { clone, origin, git } = await setup(4);
  writeFileSync(join(clone, "second.txt"), "second\n");
  const sha = await git.commitAll("feat: second commit", {});

  await git.push("origin", "main");
  const afterFirst = await git.exec(["rev-parse", "refs/remotes/origin/main"]);
  await git.push("origin", "main");
  const afterSecond = await git.exec(["rev-parse", "refs/remotes/origin/main"]);
  assert.equal(afterSecond, afterFirst, "the second push changes nothing");
  assert.equal(afterFirst, sha);

  await git.fetch("origin");
  assert.equal(await git.exec(["rev-parse", "refs/remotes/origin/main"]), await git.head("main"));
  assert.equal(execFileSync(GIT_BIN, ["rev-parse", "refs/heads/main"], { cwd: origin, stdio: "pipe" }).toString().trim(), sha);
});

test("isDirty is false on a clean clone and true after editing a tracked file", async () => {
  const { clone, git } = await setup(5);
  assert.equal(await git.isDirty(), false);

  writeFileSync(join(clone, "README.md"), "# patient, edited\n");
  assert.equal(await git.isDirty(), true);
});
