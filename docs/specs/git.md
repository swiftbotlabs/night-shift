# Spec: src/tools/git.ts (the git client the crew uses on the patient repo)

Imports: node:fs (lstatSync, readdirSync, rmSync), node:path (join, sep), run from ./exec.ts
(`run(command, args, { cwd, env?, timeoutMs? }) -> Promise<{ code, signal, stdout, stderr, timedOut }>`; never a shell).

## Exports
- `const STEP_TRAILER = "Night-Shift-Step"`, `const ITEM_TRAILER = "Night-Shift-Item"`: trailers that tie each crew
  commit to the step and the work item that made it (that is what makes effects idempotent).
- `interface GitOptions { readonly bin: string; readonly cwd: string; readonly author: { readonly name: string; readonly email: string } }`
- `class Git` with a private options field and `constructor(options: GitOptions)`. Methods:
  - `async exec(args): Promise<string>`: run options.bin with args in options.cwd, env = process.env plus
    GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL, GIT_COMMITTER_NAME, GIT_COMMITTER_EMAIL from author, timeout 120 000 ms.
    Non-zero code -> throw Error(`git ${args.join(" ")} failed (${code}): ${stderr trimmed}`). Return stdout trimmed.
  - `async tryExec(args): Promise<string | undefined>`: exec, undefined on any error.
  - `head(ref = "HEAD")`: exec rev-parse <ref>.
  - `async branchExists(branch): Promise<boolean>`: tryExec rev-parse --verify --quiet refs/heads/<branch> !== undefined.
  - `async findStepCommit(ref, stepKey, trailer = STEP_TRAILER): Promise<string | undefined>`: newest commit reachable
    from ref whose message has `<trailer>: <stepKey>`: tryExec log <ref> --format=%H --fixed-strings --grep=<trailer>: <stepKey> -n 1;
    undefined when it failed or printed "".
  - `async cleanWorkTree()`: reset --hard --quiet, then clean -fd --quiet (throws away a killed step's uncommitted changes).
  - `async isDirty(): Promise<boolean>`: status --porcelain output !== "".
  - `async commitAll(subject, trailers: Readonly<Record<string,string>>): Promise<string>`: add --all; commit --quiet
    -m <subject> -m <"Key: value" lines joined by "\n", in object order>; return head().
  - `checkout(branch)`: checkout --quiet <branch>. `createBranch(branch, from)`: checkout --quiet -B <branch> <from>.
  - `async isAncestor(commit, ref): Promise<boolean>`: tryExec merge-base --is-ancestor <commit> <ref> !== undefined.
  - `fetch(remote)`: fetch --quiet <remote>. `push(remote, branch)`: push --quiet <remote> <branch>:<branch>.
  - `async changedFiles(commit): Promise<string[]>`: show --name-only --format= <commit>, non-empty lines.
  - `async clearStaleLocks(): Promise<string[]>`: removes lock files a killed git run left behind (only safe when no
    crew git process can still run). gitDir = rev-parse --absolute-git-dir (trimmed). Remove each of index.lock,
    HEAD.lock, ORIG_HEAD.lock, FETCH_HEAD.lock, config.lock, packed-refs.lock in gitDir that is a regular file (lstat,
    no throw when missing). Then, if gitDir/refs is a directory, walk it recursively using lstat (never follow symbolic
    links, neither to directories nor to files) and remove every regular file whose name ends in ".lock". Return the
    removed paths relative to gitDir with "/" separators, sorted with an explicit compare function
    (a < b -> -1, a > b -> 1, else 0; never a bare .sort()).
