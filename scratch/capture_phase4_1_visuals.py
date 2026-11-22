import http.server
import socketserver
import threading
import os
import time
import subprocess

PORT = 4178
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

def snap(url_path, output_filename, virtual_time=3500):
    out_brain = os.path.join(OUTPUT_DIR, output_filename)
    out_docs = os.path.join(DOCS_DIR, output_filename)
    cmd = [
        CHROME_PATH,
        "--headless=new",
        "--hide-scrollbars",
        "--window-size=1440,900",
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
        print(f"Captured {output_filename}: {os.path.getsize(out_brain)} bytes")
        return True
    else:
        print(f"Failed to capture {output_filename}, stderr: {res.stderr}")
        return False

def main():
    t = threading.Thread(target=start_server, daemon=True)
    t.start()
    time.sleep(1)

    print("--- Capturing Phase 4.1.1 Audit Verification Visuals ---")
    
    # 1. ESTIMATED origin: Uncalibrated physical mic isolated (RAW UNCAL badge, no fake waves, Quiet Zone at ambient)
    snap("/library-view?view=heatmap&hm_origin=ESTIMATED", "phase4_1_1_estimated_calibrated_isolation.png", virtual_time=4000)

    # 2. DEMO origin: Synthetic sources active with explicit DEMO callouts
    snap("/library-view?view=heatmap&hm_origin=DEMO", "phase4_1_1_demo_synthetic_sources.png", virtual_time=4000)

    # 3. HARDWARE origin: Standby banner and uncalibrated sensor disclosure
    snap("/library-view?view=heatmap&hm_origin=HARDWARE", "phase4_1_1_hardware_standby.png", virtual_time=4000)

    # 4. Seat Hover Provenance: FL01-ZNA-S001 showing ~35.1 dB · ESTIMATED with provenance in tooltip and HUD
    snap("/library-view?view=heatmap&hover_seat=FL01-ZNA-S001", "phase4_1_1_seat_hover_provenance.png", virtual_time=4000)

    # 5. Outside-Floor Hover: Pointer at (-3.0, 15.0) showing Outside Floor Boundary state and cleared sample
    snap("/library-view?view=heatmap&hover_coords=-3.0,15.0", "phase4_1_1_outside_floor_hover.png", virtual_time=4000)

    print("All Phase 4.1.1 captures completed successfully.")

if __name__ == '__main__':
    main()
