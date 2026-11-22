import http.server
import socketserver
import threading
import os
import time
import json
import subprocess

PORT = 4182
DIST_DIR = r"c:\Users\Beenit\OneDrive\Desktop\LIBRARY_SEATING\frontend\dist"
OUTPUT_DIR = r"C:\Users\Beenit\.gemini\antigravity\brain\aa9655ae-0502-4090-94a4-1c0b81176e28"
DOCS_DIR = r"c:\Users\Beenit\OneDrive\Desktop\LIBRARY_SEATING\docs\images"
RESULTS_FILE = r"c:\Users\Beenit\OneDrive\Desktop\LIBRARY_SEATING\scratch\benchmark_results.json"
CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"

os.makedirs(DOCS_DIR, exist_ok=True)
os.makedirs(OUTPUT_DIR, exist_ok=True)

class BenchmarkSPAHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIST_DIR, **kwargs)

    def do_GET(self):
        req_path = self.path.split('?')[0]
        full_path = os.path.join(DIST_DIR, req_path.lstrip('/'))
        if not os.path.exists(full_path) or os.path.isdir(full_path):
            self.path = '/index.html'
        return super().do_GET()

    def do_POST(self):
        if self.path == '/api/benchmark-report':
            content_length = int(self.headers['Content-Length'])
            post_data = self.rfile.read(content_length)
            with open(RESULTS_FILE, 'wb') as f:
                f.write(post_data)
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(b'{"status":"ok"}')
            print("Received benchmark report telemetry from in-engine profiler.")
            return
        super().do_POST()

def start_server():
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("", PORT), BenchmarkSPAHandler) as httpd:
        httpd.serve_forever()

def main():
    if os.path.exists(RESULTS_FILE):
        os.remove(RESULTS_FILE)

    t = threading.Thread(target=start_server, daemon=True)
    t.start()
    time.sleep(1)

    print("--- Executing SILENTRA Phase 4.2.1 In-Engine Performance Benchmark ---")
    out_brain = os.path.join(OUTPUT_DIR, "phase4_2_1_benchmark_hud.png")
    out_docs = os.path.join(DOCS_DIR, "phase4_2_1_benchmark_hud.png")

    # Launch Chrome headless to run the benchmark
    cmd = [
        CHROME_PATH,
        "--headless=new",
        "--hide-scrollbars",
        "--window-size=1440,900",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",
        "--no-sandbox",
        f"http://localhost:{PORT}/library-view?view=3d&bench=true"
    ]

    proc = subprocess.Popen(cmd)

    # Wait up to 25 seconds for results file to be posted
    for i in range(25):
        if os.path.exists(RESULTS_FILE) and os.path.getsize(RESULTS_FILE) > 0:
            print(f"Benchmark telemetry captured after {i+1} seconds.")
            break
        time.sleep(1)

    try:
        proc.terminate()
        proc.wait(timeout=3)
    except Exception:
        pass

    # Now snap the completed benchmark HUD
    snap_cmd = [
        CHROME_PATH,
        "--headless=new",
        "--hide-scrollbars",
        "--window-size=1440,900",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        f"--screenshot={out_brain}",
        f"http://localhost:{PORT}/library-view?view=3d&bench=true"
    ]
    subprocess.run(snap_cmd, capture_output=True)

    if os.path.exists(out_brain):
        with open(out_brain, 'rb') as f_src, open(out_docs, 'wb') as f_dst:
            f_dst.write(f_src.read())
        print(f"Captured benchmark HUD screenshot: {out_brain}")

    if os.path.exists(RESULTS_FILE):
        with open(RESULTS_FILE, 'r') as f:
            data = json.load(f)
        print("\n================== BENCHMARK RESULTS SUMMARY ==================")
        print(f"User Agent: {data['testEnvironment']['userAgent']}")
        print(f"Viewport: {data['testEnvironment']['viewport']}")
        print(f"WebGL Renderer: {data['testEnvironment']['glRenderer']}")
        print(f"Initial Heatmap Generation: {data['generationTiming']['initialGenTimeMs']} ms")
        print(f"Warm Heatmap Generation: {data['generationTiming']['warmGenTimeMs']} ms")
        print("\n--- Condition Performance Metrics ---")
        for cond_name, c in data['conditions'].items():
            print(f"[{cond_name}]")
            print(f"  Avg FPS: {c['avgFps']} | Min FPS: {c['minFps']}")
            print(f"  Frame Time: Mean={c['meanFrameTimeMs']}ms, P50={c['p50FrameTimeMs']}ms, P95={c['p95FrameTimeMs']}ms, P99={c['p99FrameTimeMs']}ms")
            print(f"  WebGL Stats: Geometries={c['geometries']}, Textures={c['textures']}, Triangles={c['triangles']}")
            print(f"  JS Heap: {c['heapUsedMb']} MB")
        print("\n--- Toggle Stress Test (20 Cycles) ---")
        ts = data['toggleStressTest']
        print(f"  Initial Textures: {ts['initialTextures']} | Peak Textures: {ts['peakTextures']} | Final Textures: {ts['finalTextures']}")
        print(f"  Initial Geometries: {ts['initialGeometries']} | Final Geometries: {ts['finalGeometries']}")
        print(f"  Leak Detected: {ts['leakDetected']}")
        print("===============================================================\n")
    else:
        print("Error: Benchmark results file was not received.")

if __name__ == '__main__':
    main()
