import { execFileSync } from 'node:child_process'
import { chmod, copyFile, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Tiny Windows launcher: runs `<line 1 of NAME.launch>` with the remaining lines as leading
 * arguments, followed by its own command line verbatim; inherits cwd, env and stdio and returns the
 * child's exit code. The child runs in a kill-on-close job object, so terminating the launcher
 * (TerminateProcess / taskkill) also ends the Node process behind it, like `exec` in a sh wrapper.
 */
const LAUNCHER_CS = String.raw`
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;

class Launcher {
  [StructLayout(LayoutKind.Sequential)]
  struct BasicLimit { public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags;
    public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize; public uint ActiveProcessLimit;
    public UIntPtr Affinity; public uint PriorityClass; public uint SchedulingClass; }
  [StructLayout(LayoutKind.Sequential)]
  struct IoCounters { public ulong a, b, c, d, e, f; }
  [StructLayout(LayoutKind.Sequential)]
  struct ExtLimit { public BasicLimit Basic; public IoCounters Io; public UIntPtr ProcessMemoryLimit;
    public UIntPtr JobMemoryLimit; public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateJobObject(IntPtr attrs, string name);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool SetInformationJobObject(IntPtr job, int cls, ref ExtLimit info, uint len);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool AssignProcessToJobObject(IntPtr job, IntPtr proc);

  static int Main() {
    string self = Assembly.GetEntryAssembly().Location;
    string[] cfg = File.ReadAllLines(Path.ChangeExtension(self, ".launch"), new UTF8Encoding(false));
    StringBuilder args = new StringBuilder();
    for (int i = 1; i < cfg.Length; i++) if (cfg[i].Length > 0) args.Append('"').Append(cfg[i]).Append("\" ");
    string cl = Environment.CommandLine; int k = 0;
    if (cl.Length > 0 && cl[0] == '"') { k = cl.IndexOf('"', 1); k = k < 0 ? cl.Length : k + 1; }
    else { while (k < cl.Length && cl[k] != ' ' && cl[k] != '\t') k++; }
    args.Append(cl.Substring(k).TrimStart(' ', '\t'));
    IntPtr job = CreateJobObject(IntPtr.Zero, null);
    ExtLimit info = new ExtLimit();
    info.Basic.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    SetInformationJobObject(job, 9, ref info, (uint)Marshal.SizeOf(typeof(ExtLimit)));
    ProcessStartInfo psi = new ProcessStartInfo(cfg[0], args.ToString());
    psi.UseShellExecute = false;
    Process p = Process.Start(psi);
    AssignProcessToJobObject(job, p.Handle);
    p.WaitForExit();
    return p.ExitCode;
  }
}
`

let launcher: Promise<string> | undefined
/** Compiles the launcher once per test process with the .NET Framework compiler every Windows runner has. */
function windowsLauncher(): Promise<string> {
  launcher ??= (async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fake-exe-'))
    const src = join(dir, 'launcher.cs'), out = join(dir, 'launcher.exe')
    await writeFile(src, LAUNCHER_CS)
    const csc = join(process.env['WINDIR'] ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
    execFileSync(csc, ['/nologo', `/out:${out}`, src], { stdio: 'pipe' })
    return out
  })()
  return launcher
}

/** File name of a natively spawnable program on this host: `name.exe` on Windows, `name` elsewhere. */
export const exeName = (name: string) => process.platform === 'win32' ? `${name}.exe` : name

/**
 * Creates a natively spawnable (spawn with shell:false) program `dir/exeName(name)` that runs
 * `node <script> ...args`: a sh wrapper with `exec` on POSIX, a compiled launcher .exe on Windows
 * (production only accepts a real claude.exe there and never spawns through a shell).
 */
export async function nodeExecutable(dir: string, name: string, script: string): Promise<string> {
  const p = join(dir, exeName(name))
  if (process.platform === 'win32') {
    await copyFile(await windowsLauncher(), p)
    await writeFile(join(dir, `${name}.launch`), `${process.execPath}\n${script}\n`)
  } else {
    await writeFile(p, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`)
    await chmod(p, 0o755)
  }
  return p
}

/** Warm-up for beforeAll: compiles the Windows launcher outside any single test's timeout. */
export async function prepareNodeExecutables(): Promise<void> {
  if (process.platform === 'win32') await windowsLauncher()
}
