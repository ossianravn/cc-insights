import sys
sys.stdout.reconfigure(encoding="utf-8")
import pathlib, shutil, threading, time, json, re
import pyte
from winpty import PtyProcess

width = int(sys.argv[1])
height = 42
folder = pathlib.Path(".probe") / ("terminal-" + str(width))
folder.mkdir(parents=True, exist_ok=True)
args = [shutil.which("claude.exe"), "--strict-mcp-config", "--no-chrome"]
if len(sys.argv) > 2:
    args += ["--plugin-dir", str(pathlib.Path.cwd()), "--setting-sources", "project"]
proc = PtyProcess.spawn(args, dimensions=(height, width))
screen = pyte.Screen(width, height)
stream = pyte.Stream(screen)
lock = threading.Lock()

def pump():
    while True:
        try:
            chunk = proc.read(32768)
        except (EOFError, OSError):
            return
        if not chunk:
            return
        with lock:
            stream.feed(re.sub(r"\x1b\[\?[0-9;]+[hl]", "", chunk))
            with (folder / "terminal.ansi").open("ab") as f:
                f.write(chunk.encode("utf-8"))

threading.Thread(target=pump, daemon=True).start()
keys = {"tab":"\t","enter":"\r","back":"\x1b[Z","esc":"\x1b","down":"\x1b[B","up":"\x1b[A","pg":"\x1b[6~"}
try:
    for line in sys.stdin:
        cmd = line.strip()
        if cmd == "quit":
            break
        if cmd.startswith("show"):
            time.sleep(.35)
            with lock:
                lines = list(screen.display)
                active = []
                for y in range(height):
                    text = "".join(screen.buffer[y][x].data if screen.buffer[y][x].reverse else " " for x in range(width)).strip()
                    if text:
                        active.append(text)
                print("\n".join(s.rstrip() for s in lines), "Focus", active, flush=True)
                if len(cmd.split()) == 2:
                    (folder / (cmd.split()[1]+".txt")).write_text("\n".join(lines), encoding="utf-8")
        else:
            parts = cmd.split()
            if parts and parts[0] in keys:
                for _ in range(int(parts[1]) if len(parts)>1 else 1):
                    proc.write(keys[parts[0]])
                    time.sleep(.09)
            else:
                proc.write(cmd)
finally:
    if proc.isalive():
        proc.write("\x1b")
        time.sleep(.2)
        proc.write("\x03\x03")
        time.sleep(.5)
        if proc.isalive():
            proc.terminate(force=True)
