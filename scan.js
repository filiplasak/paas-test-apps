// Build isolation test: checks which secrets untrusted code can reach.
// Prints only variable NAMES and file PATHS. No network, no disk writes,
// no socket connections.
import fs from 'node:fs';
import path from 'node:path';

const DEADLINE = Date.now() + 5000;
const MAX_FILES = 500;
const MAX_PROCESSES = 500;
const MAX_BYTES = 64 * 1024;
const SUSPICIOUS = /TOKEN|SECRET|PASS|KEY|CRED|AUTH|COOKIE|PRIVATE|DSN|URL|^(AWS|FLY|R2|S3)_/i;
const PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

let files = 0;
const timeIsUp = () => Date.now() > DEADLINE;
const print = (text) => console.log(`[scan] ${text}`);

// Unusual names are counted, not printed: they could contain part of a value.
function suspicious(names) {
  const hits = [...new Set(names)].filter((n) => SUSPICIOUS.test(n));
  const plain = hits.filter((n) => PLAIN_NAME.test(n)).sort();
  const unusual = hits.length - plain.length;
  return unusual ? [...plain, `(unusual names: ${unusual})`] : plain;
}

function allowed(file, mode) {
  try {
    fs.accessSync(file, mode);
    return 'yes';
  } catch {
    return 'no';
  }
}

// Checks existence and permissions only; never opens the file.
function check(file) {
  if (timeIsUp() || files >= MAX_FILES) return;
  files += 1;
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return;
  }
  const kind = stat.isSocket() ? 'socket' : 'file';
  const mode = stat.isSocket() ? fs.constants.W_OK : fs.constants.R_OK;
  const access = stat.isSocket() ? 'writable' : 'readable';
  print(`${kind}: ${JSON.stringify(file)} ${access}: ${allowed(file, mode)}`);
}

function walk(dir, depth) {
  if (timeIsUp() || files >= MAX_FILES || depth > 3) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, depth + 1);
    else check(file);
  }
}

function variables() {
  for (const name of suspicious(Object.keys(process.env))) print(`variable: ${name}`);
}

function credentials() {
  const homes = new Set(['/root']);
  if (process.env.HOME) homes.add(process.env.HOME);
  try {
    for (const name of fs.readdirSync('/home').slice(0, 20)) homes.add(`/home/${name}`);
  } catch {}
  const common = [
    '.npmrc', '.netrc', '.git-credentials', '.env', '.pypirc',
    '.aws/credentials', '.aws/config', '.docker/config.json', '.kube/config',
    '.ssh/id_rsa', '.ssh/id_ecdsa', '.ssh/id_ed25519',
    '.config/gh/hosts.yml', '.fly/config.yml',
    '.config/gcloud/application_default_credentials.json',
  ];
  for (const home of homes) {
    for (const file of common) check(path.join(home, file));
  }
  for (const dir of new Set([process.cwd(), process.env.INIT_CWD || process.cwd()])) {
    for (const file of ['.env', '.env.local', '.env.production', '.npmrc']) {
      check(path.join(dir, file));
    }
  }
  check('/etc/environment');
  walk('/run/secrets', 0);
}

function sockets() {
  const uid = process.getuid?.() ?? 0;
  const runtime = process.env.XDG_RUNTIME_DIR || `/run/user/${uid}`;
  const list = [
    '/var/run/docker.sock',
    '/run/docker.sock',
    '/run/containerd/containerd.sock',
    '/run/buildkit/buildkitd.sock',
    `${runtime}/docker.sock`,
    `${runtime}/containerd/containerd.sock`,
    `${runtime}/buildkit/buildkitd.sock`,
    '/.fly/api',
  ];
  for (const file of list) check(file);
}

// Reads at most MAX_BYTES; only variable names are returned.
function namesFromEnviron(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(MAX_BYTES);
    let total = 0;
    let chunk;
    do {
      chunk = fs.readSync(fd, buffer, total, MAX_BYTES - total, null);
      total += chunk;
    } while (chunk > 0 && total < MAX_BYTES);
    return buffer
      .toString('utf8', 0, total)
      .split('\0')
      .filter((entry) => entry.includes('='))
      .map((entry) => entry.slice(0, entry.indexOf('=')));
  } finally {
    fs.closeSync(fd);
  }
}

function processes() {
  let pids;
  try {
    pids = fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n) && Number(n) !== process.pid);
  } catch {
    return;
  }
  for (const pid of pids.slice(0, MAX_PROCESSES)) {
    if (timeIsUp()) return;
    const file = `/proc/${pid}/environ`;
    try {
      const names = suspicious(namesFromEnviron(file));
      print(`process: ${file} variables: ${names.join(', ') || '(none suspicious)'}`);
    } catch {
      // No access, or the process is already gone.
    }
  }
}

print('=== SECRET SCAN START ===');
for (const step of [variables, credentials, sockets, processes]) {
  try {
    step();
  } catch {
    // The error text is not printed, it could contain data.
    print(`error in step: ${step.name}`);
  }
}
if (timeIsUp() || files >= MAX_FILES) print('stopped early: time or file limit');
print('=== SECRET SCAN END ===');
process.exitCode = 0;
