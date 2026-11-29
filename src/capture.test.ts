/**
 * Building the capture command on each system, listing devices, and the
 * allowlist: every command the plugin builds passes it, and nothing that
 * would write a file, read one, listen beyond 127.0.0.1 or run something
 * else does.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureCommand, commandFor, listCommands, loopbackDevice, parseFfmpegDevices, parsePactlSources, parsePwDump, type CaptureSpec, type Platform } from './capture.ts';
import { allowed, check, NotAllowed } from './guard.ts';
import { hostKind, urlRefused } from './hosts.ts';

const spec = (p: Partial<CaptureSpec> = {}): CaptureSpec => ({ platform: 'linux', tool: 'auto', input: 'microphone', device: '', ...p });
const all = () => true;

test('Linux: pw-record first, raw 16 kHz mono s16 to its standard output, named so the sound settings say who records', () => {
  const c = captureCommand(spec(), all)!;
  assert.equal(c.cmd, 'pw-record');
  assert.deepEqual(c.args, ['--raw', '--rate', '16000', '--channels', '1', '--format', 's16', '--latency', '40ms', '-P', '{ node.name = "kiosko-captions", node.description = "Kiosko captions" }', '-']);
  const dev = captureCommand(spec({ device: 'alsa_input.usb-Jabra-00.mono-fallback' }), all)!;
  assert.deepEqual(dev.args.slice(dev.args.indexOf('--target'), dev.args.indexOf('--target') + 2), ['--target', 'alsa_input.usb-Jabra-00.mono-fallback']);
  // The computer's sound: the output's monitor.
  const mon = captureCommand(spec({ input: 'monitor' }), all)!;
  assert.match(mon.args.join(' '), /stream\.capture\.sink = true/);
  assert.equal(mon.args.at(-1), '-');
});

test('Linux: parec, arecord and ffmpeg when pw-record is missing; arecord cannot hear the computer', () => {
  const only = (name: string) => (cmd: string) => cmd === name;
  assert.deepEqual(captureCommand(spec(), only('parec')), { cmd: 'parec', args: ['--format=s16le', '--rate=16000', '--channels=1', '--latency-msec=40', '--client-name=Kiosko captions', '--stream-name=kiosko-captions', '--device=@DEFAULT_SOURCE@'] });
  assert.equal(captureCommand(spec({ input: 'monitor' }), only('parec'))!.args.at(-1), '--device=@DEFAULT_MONITOR@');
  assert.equal(captureCommand(spec({ input: 'monitor', device: 'alsa_output.pci-0000_00_1f.3.analog-stereo' }), only('parec'))!.args.at(-1), '--device=alsa_output.pci-0000_00_1f.3.analog-stereo.monitor');
  assert.deepEqual(captureCommand(spec({ device: 'hw:1,0' }), only('arecord')), { cmd: 'arecord', args: ['-q', '-t', 'raw', '-f', 'S16_LE', '-r', '16000', '-c', '1', '-D', 'hw:1,0'] });
  assert.equal(captureCommand(spec({ input: 'monitor' }), only('arecord')), null);
  assert.deepEqual(captureCommand(spec(), only('ffmpeg'))!.args.slice(4, 8), ['-f', 'pulse', '-i', 'default']);
  assert.equal(captureCommand(spec(), () => false), null);
  // A tool asked for by name is the only one tried.
  assert.equal(captureCommand(spec({ tool: 'arecord' }), only('pw-record')), null);
});

test('macOS: ffmpeg with avfoundation; the computer\'s sound through a loopback device', () => {
  const mac = (p: Partial<CaptureSpec>) => captureCommand(spec({ platform: 'darwin', ...p }), all);
  assert.deepEqual(mac({}), { cmd: 'ffmpeg', args: ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'avfoundation', '-i', ':default', '-ac', '1', '-ar', '16000', '-acodec', 'pcm_s16le', '-f', 's16le', 'pipe:1'] });
  assert.equal(mac({ device: 'MacBook Pro Microphone' })!.args[7], ':MacBook Pro Microphone');
  assert.equal(mac({ input: 'monitor' }), null, 'no loopback device: nothing to listen to');
  const devices = { inputs: [{ value: 'MacBook Pro Microphone', label: 'MacBook Pro Microphone' }, { value: 'BlackHole 2ch', label: 'BlackHole 2ch' }], outputs: [] };
  assert.equal(mac({ input: 'monitor', devices })!.args[7], ':BlackHole 2ch');
  // pw-record and friends are Linux only.
  assert.equal(commandFor('pw-record', spec({ platform: 'darwin' })), null);
});

test('Windows: ffmpeg with dshow, a device by name (the first one when none is set); "Stereo Mix" for the computer\'s sound', () => {
  const devices = { inputs: [{ value: 'Microphone (Realtek(R) Audio)', label: 'Microphone (Realtek(R) Audio)' }, { value: 'Stereo Mix (Realtek(R) Audio)', label: 'Stereo Mix (Realtek(R) Audio)' }], outputs: [] };
  const win = (p: Partial<CaptureSpec>) => captureCommand(spec({ platform: 'win32', devices, ...p }), all);
  assert.deepEqual(win({})!.args.slice(4, 8), ['-f', 'dshow', '-i', 'audio=Microphone (Realtek(R) Audio)']);
  assert.equal(win({ input: 'monitor' })!.args[7], 'audio=Stereo Mix (Realtek(R) Audio)');
  assert.equal(win({ devices: { inputs: [], outputs: [] } }), null);
  assert.equal(loopbackDevice([{ value: 'CABLE Output (VB-Audio Virtual Cable)', label: 'CABLE Output (VB-Audio Virtual Cable)' }]), 'CABLE Output (VB-Audio Virtual Cable)');
});

test('every command the plugin builds, on every system, passes the allowlist', () => {
  const devices = { inputs: [{ value: 'Mic', label: 'Mic' }, { value: 'BlackHole 2ch', label: 'BlackHole 2ch' }, { value: 'Stereo Mix', label: 'Stereo Mix' }], outputs: [] };
  for (const platform of ['linux', 'darwin', 'win32'] as Platform[])
    for (const tool of ['pw-record', 'parec', 'arecord', 'ffmpeg'] as const)
      for (const input of ['microphone', 'monitor'] as const)
        for (const device of ['', 'alsa_input.pci-0000_00_1f.3.analog-stereo', 'Mic']) {
          const c = commandFor(tool, { platform, tool, input, device, devices });
          if (c) assert.ok(allowed(c.cmd, c.args), `${platform} ${tool} ${input} ${device}: ${c.args.join(' ')}`);
        }
  for (const platform of ['linux', 'darwin', 'win32'] as Platform[]) for (const c of listCommands(platform)) assert.ok(allowed(c.cmd, c.args), `${platform} list ${c.cmd}`);
  assert.ok(allowed('/usr/local/bin/whisper-server', ['-m', '/home/u/.local/share/kiosko/data/captions/models/ggml-base-q5_1.bin', '--host', '127.0.0.1', '--port', '41234', '-t', '4', '-nlp']));
  assert.ok(allowed('C:\\whisper\\whisper-server.exe', ['-m', 'C:\\models\\ggml-base.bin', '--host', '127.0.0.1', '--port', '41234', '-t', '4', '-nlp']));
});

test('the allowlist refuses writing a file, reading one, listening on the network and anything else', () => {
  const refused: [string, string[]][] = [
    // An output file instead of the pipe.
    ['pw-record', ['--raw', '--rate', '16000', '--channels', '1', '--format', 's16', '/tmp/room.wav']],
    ['pw-record', ['--rate', '16000', '--channels', '1', '--format', 's16', '-']],
    ['arecord', ['-q', '-t', 'raw', '-f', 'S16_LE', '-r', '16000', '-c', '1', 'room.raw']],
    ['parec', ['--format=s16le', '--rate=16000', '--channels=1', 'room.raw']],
    ['parec', ['--format=s16le', '--rate=16000', '--channels=1', '--file-format=wav']],
    ['ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'avfoundation', '-i', ':default', '-ac', '1', '-ar', '16000', '-acodec', 'pcm_s16le', '-f', 's16le', '/tmp/room.raw']],
    // Reading a file or a URL.
    ['ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'wav', '-i', '/home/u/secret.wav', '-ac', '1', '-ar', '16000', '-acodec', 'pcm_s16le', '-f', 's16le', 'pipe:1']],
    ['ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'pulse', '-i', 'http://example.com/a', '-ac', '1', '-ar', '16000', '-acodec', 'pcm_s16le', '-f', 's16le', 'pipe:1']],
    // The engine on the network, or writing the audio to a temporary file.
    ['whisper-server', ['-m', 'ggml-base.bin', '--host', '0.0.0.0', '--port', '8080']],
    ['whisper-server', ['-m', 'ggml-base.bin', '--host', '127.0.0.1', '--port', '8080', '--convert']],
    ['whisper-server', ['-m', 'ggml-base.bin', '--host', '127.0.0.1', '--port', '8080', '--tmp-dir', '/tmp']],
    ['whisper-server', ['-m', 'ggml-base.bin', '--port', '8080']],
    ['pactl', ['unload-module', '1']],
    ['pw-dump', ['--monitor']],
    ['sh', ['-c', 'arecord > x.wav']],
    ['whisper-cli', ['-m', 'ggml-base.bin', '-f', 'x.wav']],
    ['pw-record', ['--raw', '--rate', '16000', '--channels', '1', '--format', 's16', '--target', '--properties', '-']],
  ];
  for (const [cmd, args] of refused) {
    assert.equal(allowed(cmd, args), false, `${cmd} ${args.join(' ')}`);
    assert.throws(() => check(cmd, args), NotAllowed);
  }
});

test('devices: PipeWire\'s graph, pactl, and ffmpeg\'s lists on macOS and Windows', () => {
  const dump = JSON.stringify([
    { id: 31, type: 'PipeWire:Interface:Node', info: { props: { 'media.class': 'Audio/Source', 'node.name': 'alsa_input.pci-0000_00_1f.3.analog-stereo', 'node.description': 'Built-in Audio Analog Stereo' } } },
    { id: 32, type: 'PipeWire:Interface:Node', info: { props: { 'media.class': 'Audio/Sink', 'node.name': 'alsa_output.pci-0000_00_1f.3.analog-stereo', 'node.description': 'Built-in Audio Analog Stereo' } } },
    { id: 40, type: 'PipeWire:Interface:Node', info: { props: { 'media.class': 'Stream/Input/Audio', 'node.name': 'kiosko-captions' } } },
    { id: 41, type: 'PipeWire:Interface:Port', info: { props: {} } },
  ]);
  assert.deepEqual(parsePwDump(dump), {
    inputs: [{ value: 'alsa_input.pci-0000_00_1f.3.analog-stereo', label: 'Built-in Audio Analog Stereo' }],
    outputs: [{ value: 'alsa_output.pci-0000_00_1f.3.analog-stereo', label: 'Built-in Audio Analog Stereo' }],
  });
  assert.deepEqual(parsePwDump('not json'), { inputs: [], outputs: [] });
  const pactl = '55\talsa_output.pci-0000_00_1f.3.analog-stereo.monitor\tPipeWire\ts32le 2ch 48000Hz\tSUSPENDED\n56\talsa_input.pci-0000_00_1f.3.analog-stereo\tPipeWire\ts32le 2ch 48000Hz\tSUSPENDED\n';
  assert.deepEqual(parsePactlSources(pactl).outputs.map((d) => d.value), ['alsa_output.pci-0000_00_1f.3.analog-stereo']);
  assert.deepEqual(parsePactlSources(pactl).inputs.map((d) => d.value), ['alsa_input.pci-0000_00_1f.3.analog-stereo']);
  const mac = '[AVFoundation indev @ 0x7f] AVFoundation video devices:\n[AVFoundation indev @ 0x7f] [0] FaceTime HD Camera\n[AVFoundation indev @ 0x7f] AVFoundation audio devices:\n[AVFoundation indev @ 0x7f] [0] MacBook Pro Microphone\n[AVFoundation indev @ 0x7f] [1] BlackHole 2ch\n: Input/output error';
  assert.deepEqual(parseFfmpegDevices(mac, 'darwin').inputs.map((d) => d.value), ['MacBook Pro Microphone', 'BlackHole 2ch']);
  const win = '[dshow @ 000001] "Integrated Camera" (video)\n[dshow @ 000001]   Alternative name "@device_pnp_..."\n[dshow @ 000001] "Microphone Array (Realtek(R) Audio)" (audio)\n[dshow @ 000001] "Stereo Mix (Realtek(R) Audio)" (audio)\n';
  assert.deepEqual(parseFfmpegDevices(win, 'win32').inputs.map((d) => d.value), ['Microphone Array (Realtek(R) Audio)', 'Stereo Mix (Realtek(R) Audio)']);
});

test('servers: this machine always, the local network only if allowed, the internet never', () => {
  assert.equal(hostKind('127.0.0.1'), 'loopback');
  assert.equal(hostKind('localhost'), 'loopback');
  assert.equal(hostKind('[::1]'), 'loopback');
  assert.equal(hostKind('192.168.1.20'), 'lan');
  assert.equal(hostKind('nas.local'), 'lan');
  assert.equal(hostKind('8.8.8.8'), 'public');
  assert.equal(hostKind('api.openai.com'), 'public');
  assert.equal(urlRefused('http://127.0.0.1:8080', false), null);
  assert.match(urlRefused('http://192.168.1.20:8080', false)!, /local network/);
  assert.equal(urlRefused('http://192.168.1.20:8080', true), null);
  assert.match(urlRefused('https://api.example.com/v1', true)!, /never leave/);
  assert.match(urlRefused('file:///etc/passwd', true)!, /only http/);
});
