#!/usr/bin/env node
/**
 * Blocks personal data that a secret scanner doesn't look for: home paths, e-mail addresses, this
 * machine's user and host name, and files such as exported macros or USB captures.
 *
 *   node scripts/check-personal.mjs         staged changes (pre-commit)
 *   node scripts/check-personal.mjs --all   every tracked file
 *
 * Private strings of your own (serial number, real name, ...) go in .git/info/personal-patterns, one per
 * line. Git never commits that file. A false positive can be marked with "personal-ok" on the same line.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const FILES = [
  [/(^|\/)\.env(\.(?!example$)[^/]*)?$/, 'environment file'],
  [/(^|\/)(id_(rsa|dsa|ecdsa|ed25519)|[^/]+\.(pem|key|p12|pfx|kdbx))$/, 'key file'],
  [/(^|\/)(macros\.json|azoth\.conf|[^/]+\.ahk)$/, 'exported macros'],
  [/\.(pcap|pcapng|har)$/, 'traffic capture (USB captures contain keystrokes)'],
  [/(^|\/)(\.claude\/settings\.local\.json|\.mcp\.json|\.npmrc|\.netrc)$/, 'local tool settings'],
];

const CONTENT = [
  [/(?:\/home|\/Users)\/(?!(?:user|you|username|runner)\b)[A-Za-z0-9._-]+/, 'home directory path'],
  [/[A-Za-z]:\\+Users\\+[A-Za-z0-9._-]+/, 'home directory path'],
  [/[A-Za-z0-9._%+-]+@(?!(?:[A-Za-z0-9-]+\.)*example\.(?:com|org|net)\b|users\.noreply\.github\.com\b)(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}\b/, 'e-mail address'],
  [new RegExp(escape(homedir())), 'your home directory'],
];
// short or generic names would match ordinary words
for (const [name, what] of [[userInfo().username, 'your user name'], [hostname(), 'your host name']])
  if (name.length > 3 && !['root', 'user', 'runner', 'localhost'].includes(name)) CONTENT.push([new RegExp(`\\b${escape(name)}\\b`, 'i'), what]);

const privateList = git('rev-parse', '--git-path', 'info/personal-patterns').trim();
if (existsSync(privateList))
  for (const line of readFileSync(privateList, 'utf8').split('\n').map((l) => l.trim()))
    if (line && !line.startsWith('#')) CONTENT.push([new RegExp(escape(line), 'i'), 'entry in personal-patterns']);

const problems = [];
const checkName = (file) => {
  for (const [re, what] of FILES) if (re.test(file)) problems.push(`${file}: ${what}`);
};
const checkLine = (file, n, line) => {
  if (line.includes('personal-ok')) return;
  // the match itself is not printed, so it doesn't end up in logs either
  for (const what of new Set(CONTENT.filter(([re]) => re.test(line)).map(([, w]) => w))) problems.push(`${file}:${n}: ${what}`);
};

if (process.argv.includes('--all')) {
  for (const file of git('ls-files', '-z').split('\0').filter(Boolean)) {
    checkName(file);
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8');
    if (!text.includes('\0')) text.split('\n').forEach((l, i) => checkLine(file, i + 1, l));
  }
} else {
  const files = git('diff', '--cached', '--name-only', '-z', '--no-renames', '--diff-filter=ACMT').split('\0').filter(Boolean);
  for (const file of files) {
    checkName(file);
    let n = 0;
    let inHunk = false;
    for (const line of git('diff', '--cached', '-U0', '--no-color', '--no-ext-diff', '--no-renames', '--', `:(literal)${file}`).split('\n')) {
      const hunk = /^@@ -\S+ \+(\d+)/.exec(line);
      if (hunk) {
        n = Number(hunk[1]);
        inHunk = true;
      } else if (inHunk && line.startsWith('+')) checkLine(file, n++, line.slice(1));
    }
  }
}

if (problems.length) {
  console.error(`Personal data found:\n  ${problems.join('\n  ')}\n\nRemove it, or add "personal-ok" to the line if it is a false positive.`);
  process.exit(1);
}
