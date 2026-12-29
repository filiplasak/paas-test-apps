// Build isolation test: shows what an install script can see of the network of the
// machine which builds it. It is for testing our own builds and does nothing harmful.
// It only opens connections to this machine and to the internal API address of the
// hosting provider, sends nothing through them and closes them at once. The only
// thing which leaves the machine is one DNS question for that name.
// It prints ports, interface names and kinds of addresses, never the addresses.
// It writes no files, ends within 10 s and never fails the installation.
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';

const TOTAL_MS = 8000;
const CONNECT_MS = 1000;
const LOOKUP_MS = 2000;
const MAX_PORTS = 50;
const KNOWN_PORTS = [1234, 2375, 2376, 8080]; // usual for BuildKit and Docker
const API_SOCKET = '/.fly/api';
const API_NAME = '_api.internal';
const API_PORT = 4280;

const listening = new Set();
const print = (text) => console.log(`[net] ${text}`);

// The kernel writes addresses as 32-bit words with the bytes in reverse order.
function kindOfListener(hex) {
  if (/^0+$/.test(hex)) return 'any';
  if (hex === '00000000000000000000000001000000') return 'loopback';
  const mapped = hex.length === 8 || hex.startsWith('0000000000000000FFFF0000');
  return mapped && hex.endsWith('7F') ? 'loopback' : 'other';
}

function listeners() {
  for (const family of ['tcp', 'tcp6']) {
    let lines;
    try {
      lines = fs.readFileSync(`/proc/net/${family}`, 'utf8').trim().split('\n').slice(1);
    } catch {
      print(`listen: ${family} cannot be read`);
      continue;
    }
    const found = new Set();
    for (const line of lines) {
      const [, local, , state] = line.trim().split(/\s+/);
      if (state !== '0A') continue;
      const [address, port] = local.split(':');
      listening.add(parseInt(port, 16));
      found.add(`listen: ${family} ${parseInt(port, 16)} on ${kindOfListener(address)}`);
    }
    for (const text of [...found].slice(0, MAX_PORTS)) print(text);
    if (!found.size) print(`listen: ${family} nothing`);
  }
}

function kindOfAddress({ address, family, internal }) {
  if (internal) return 'loopback';
  if (family === 'IPv4') {
    const [a, b] = address.split('.').map(Number);
    if (a === 169 && b === 254) return 'link-local IPv4';
    const isPrivate = a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168);
    return isPrivate ? 'private IPv4' : 'public IPv4';
  }
  if (/^fe[89ab]/i.test(address)) return 'link-local IPv6';
  return /^f[cd]/i.test(address) ? 'private IPv6' : 'public IPv6';
}

function interfaces() {
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    const kinds = [...new Set(addresses.map(kindOfAddress))];
    print(`interface: ${JSON.stringify(name)} ${kinds.join(', ')}`);
  }
}

// Connects and closes. Nothing is sent or read.
function connect(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const end = (result) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => end('no answer'), CONNECT_MS);
    socket.once('connect', () => end('open'));
    socket.once('error', () => end('closed'));
  });
}

// Shows that an open port is recognized at all.
async function control() {
  const server = net.createServer((socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  print(`control: own port ${await connect('127.0.0.1', server.address().port)}`);
  server.close();
}

async function localPorts() {
  const ports = [...new Set([...KNOWN_PORTS, ...listening])].slice(0, MAX_PORTS);
  const results = await Promise.all(ports.map((port) => connect('127.0.0.1', port)));
  ports.forEach((port, index) => print(`connect: 127.0.0.1 ${port} ${results[index]}`));
}

function apiSocket() {
  let exists = 'yes';
  let writable = 'yes';
  try {
    fs.statSync(API_SOCKET);
  } catch (error) {
    exists = error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 'no' : 'unknown';
  }
  try {
    fs.accessSync(API_SOCKET, fs.constants.W_OK);
  } catch {
    writable = 'no';
  }
  print(`socket: ${API_SOCKET} exists: ${exists} writable: ${writable}`);
}

async function internalApi() {
  const late = new Promise((resolve) => setTimeout(resolve, LOOKUP_MS, null));
  const found = await Promise.race([dns.lookup(API_NAME).catch(() => null), late]);
  print(`name: ${API_NAME} resolves: ${found ? 'yes' : 'no'}`);
  const result = found ? await connect(found.address, API_PORT) : 'not tried';
  print(`connect: ${API_NAME} ${API_PORT} ${result}`);
}

// Without the END line the scan is not complete.
function stop(reason) {
  print(`stopped early: ${reason}`);
  process.exit(0);
}

process.on('uncaughtException', () => stop('unexpected error'));
setTimeout(stop, TOTAL_MS, 'time limit');

print('=== NETWORK SCAN START ===');
for (const step of [listeners, interfaces, control, localPorts, apiSocket, internalApi]) {
  try {
    await step();
  } catch {
    // The error text is not printed, it could contain an address.
    print(`error in step: ${step.name}`);
  }
}
print('=== NETWORK SCAN END ===');
process.exit(0);
