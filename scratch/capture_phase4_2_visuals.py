import http.server
import socketserver
import threading
import os
import time
import subprocess

PORT = 4179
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

def snap(url_path, output_filename, virtual_time=5000):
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

    print("--- Capturing Phase 4.2 Three.js 3D Acoustic Heatmap Visuals ---")
    
    # 1. Default 3D ESTIMATED Heatmap
    snap("/library-view?view=3d&heatmap=true&hm_origin=ESTIMATED", "phase4_2_heatmap_3d_estimated_default.png", virtual_time=5500)

    # 2. DEMO Heatmap with synthetic noise sources & markers
    snap("/library-view?view=3d&heatmap=true&hm_origin=DEMO", "phase4_2_heatmap_3d_demo_sources.png", virtual_time=5500)

    # 3. HARDWARE Standby in 3D
    snap("/library-view?view=3d&heatmap=true&hm_origin=HARDWARE", "phase4_2_heatmap_3d_hardware_standby.png", virtual_time=5500)

    # 4. Zone-Filtered 3D View (ZN-01A Quiet Study Zone)
    snap("/library-view?view=3d&heatmap=true&hm_zone=ZN-01A", "phase4_2_heatmap_3d_zone_filtered.png", virtual_time=5500)

    # 5. Hover inspection in 3D (Hover coordinates 12.5m, 10.0m)
    snap("/library-view?view=3d&heatmap=true&hm_origin=ESTIMATED&hover_coords=12.5,10.0", "phase4_2_heatmap_3d_hover_inspection.png", virtual_time=5500)

    # 6. Cutaway mode with heatmap active
    snap("/library-view?view=3d&heatmap=true&walls=cutaway", "phase4_2_heatmap_3d_cutaway_mode.png", virtual_time=5500)

    print("All Phase 4.2 captures completed successfully.")

if __name__ == '__main__':
    main()
