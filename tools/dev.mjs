// npm run dev: the game server and the web app together, in one terminal. Each line is tagged with where it came from;
// Ctrl-C (or either one stopping) stops both.
import { spawn } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const parts = [
    { tag: 'server', colour: 36, args: ['run', 'dev', '-w', '@bb/server'] },
    { tag: 'web', colour: 35, args: ['run', 'dev', '-w', '@bb/web'] },
];
const kids = [];
let stopping = false;
function stop(code = 0) {
    if (stopping) return;
    stopping = true;
    for (const k of kids) if (k.exitCode === null) k.kill('SIGINT');
    setTimeout(() => process.exit(code), 500);
}
for (const p of parts) {
    const k = spawn(npm, p.args, { stdio: ['inherit', 'pipe', 'pipe'], env: { ...process.env, FORCE_COLOR: '1' } });
    const label = `\x1b[${p.colour}m[${p.tag}]\x1b[0m `;
    for (const stream of [k.stdout, k.stderr]) {
        let rest = '';
        stream.on('data', chunk => {
            const lines = (rest + chunk).split('\n');
            rest = lines.pop() ?? '';
            for (const l of lines) (stream === k.stderr ? process.stderr : process.stdout).write(label + l + '\n');
        });
    }
    k.on('exit', code => { if (!stopping) { console.log(`${label}stopped (${code ?? 'signal'}): stopping the rest`); stop(code ?? 0); } });
    kids.push(k);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
