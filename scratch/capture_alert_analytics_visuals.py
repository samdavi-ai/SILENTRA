import http.server
import socketserver
import threading
import os
import time
import subprocess

PORT = 4183
DIST_DIR = r"c:\Users\Beenit\OneDrive\Desktop\LIBRARY_SEATING\frontend\dist"
OUTPUT_DIR = r"C:\Users\Beenit\.gemini\antigravity\brain\aa9655ae-0502-4090-94a4-1c0b81176e28"
DOCS_DIR = r"c:\Users\Beenit\OneDrive\Desktop\LIBRARY_SEATING\docs\images"
CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"

os.makedirs(DOCS_DIR, exist_ok=True)
os.makedirs(OUTPUT_DIR, exist_ok=True)

class SPAHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIST_DIR, **kwargs)

    def do_GET(self):
        req_path = self.path.split('?')[0]
        full_path = os.path.join(DIST_DIR, req_path.lstrip('/'))
        if not os.path.exists(full_path) or os.path.isdir(full_path):
            self.path = '/index.html'
        return super().do_GET()

def start_server():
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("", PORT), SPAHandler) as httpd:
        httpd.serve_forever()

def snap(url_path, output_filename, width=1440, height=960, virtual_time=4000):
    out_brain = os.path.join(OUTPUT_DIR, output_filename)
    out_docs = os.path.join(DOCS_DIR, output_filename)
    cmd = [
        CHROME_PATH,
        "--headless=new",
        "--hide-scrollbars",
        f"--window-size={width},{height}",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        "--run-all-compositor-stages-before-draw",
        f"--virtual-time-budget={virtual_time}",
        f"--screenshot={out_brain}",
        f"http://localhost:{PORT}{url_path}"
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if os.path.exists(out_brain) and os.path.getsize(out_brain) > 0:
        with open(out_brain, 'rb') as f_src, open(out_docs, 'wb') as f_dst:
            f_dst.write(f_src.read())
        print(f"Captured: {output_filename} ({os.path.getsize(out_brain)} bytes)")
    else:
        print(f"Failed to capture {output_filename}: {res.stderr}")

if __name__ == "__main__":
    t = threading.Thread(target=start_server, daemon=True)
    t.start()
    time.sleep(1)

    print("Capturing Phase 4.3.2 Analytics Visuals...")
    # 1. Analytics Overview
    snap("/noise-monitoring?tab=analytics", "phase4_3_2_analytics_overview.png", 1440, 1000)

    # 2. Analytics with Alert Inspector Panel open
    snap("/noise-monitoring?tab=analytics&alert=first", "phase4_3_2_analytics_details_inspector.png", 1520, 1050)

    # 3. Zone Matrix & Duration Severity focus
    snap("/noise-monitoring?tab=analytics", "phase4_3_2_analytics_zone_comparison.png", 1440, 900)

    # 4. Hardware Standby View (Zero verified alerts notice)
    snap("/noise-monitoring?tab=analytics&origin=HARDWARE", "phase4_3_2_analytics_hardware_standby.png", 1440, 960)

    print("All captures completed.")
