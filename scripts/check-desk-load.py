"""Run three Windows desk replays under bounded contention. Requires psutil."""
from pathlib import Path
import subprocess
import sys
import time
import psutil


def main():
    root = Path(__file__).resolve().parents[1]
    proc = psutil.Process()
    cpus = proc.cpu_affinity()
    if len(cpus) < 2:
        raise SystemExit('Need two logical processors')
    # Only this test tree inherits the restriction. The competing worker
    # consumes one core and has its own deadline if the harness exits early.
    proc.cpu_affinity(cpus[-2:])
    busy = 'import time\nend=time.monotonic()+300\nwhile time.monotonic()<end: pass'
    with subprocess.Popen([sys.executable, '-c', busy]) as load:
        try:
            worker = psutil.Process(load.pid)
            failed = False
            for run in range(1, 4):
                worker.cpu_percent()
                start = time.monotonic()
                result = subprocess.run(['node', 'scripts/check-desk-controls.mjs'], cwd=root)
                cpu = worker.cpu_percent()
                print(f'round {run} elapsed={time.monotonic()-start:.1f}s '
                      f'load={cpu:.1f}% of one logical CPU exit={result.returncode}', flush=True)
                failed |= result.returncode != 0 or cpu < 50
            return int(failed)
        finally:
            load.terminate()


if __name__ == '__main__':
    sys.exit(main())
