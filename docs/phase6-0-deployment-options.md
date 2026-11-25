# SILENTRA — Phase 6.0: Deployment Architecture Options Evaluation

## 1. Executive Summary & Comparative Matrix

SILENTRA is an enterprise-grade IoT platform comprising a multi-container stack:
1. `frontend` (Unprivileged NGINX + React SPA)
2. `backend` (Unprivileged FastAPI REST + Ingestion + Outbox Dispatcher)
3. `db` (PostgreSQL 16 Relational Engine)
4. `mqtt` (Eclipse Mosquitto 2.0 MQTT/MQTTS Telemetry Bus)
5. `redis` (Redis 7 In-Memory Cache & Distributed Limiter)

To transition from the current software baseline into a live runtime environment, three primary deployment pathways are evaluated.

---

## 2. Comparative Evaluation Matrix

| Evaluation Dimension | Option A: Docker Desktop + WSL2 (Windows 11) | Option B: Ubuntu Virtual Machine (Local Hypervisor) | Option C: Dedicated Linux Server (LAN / Cloud VM) |
| :--- | :--- | :--- | :--- |
| **Setup Complexity** | **High / Invasive**<br>Requires Windows Admin rights, BIOS virtualization, `wsl --install`, Docker Desktop installer, WSL2 kernel updates, and Windows Defender exclusions. | **Medium**<br>Requires installing VirtualBox/Hyper-V, provisioning an Ubuntu 24.04 ISO, configuring virtual disks, and installing Docker Engine via `apt`. | **Low / Standard**<br>Native Linux server setup (`apt install docker-ce docker-compose-plugin`). Clean standard Linux environment with zero desktop virtualization overhead. |
| **Resource Overhead** | **Heavy**<br>Windows 11 already uses ~13 GB RAM. Docker Desktop + `vmmem` (WSL2 VM) consumes 2-4 GB baseline idle, leaving limited headroom for IDE and tools. | **Moderate / Heavy**<br>Requires fixed RAM allocation (4-8 GB) reserved exclusively for the hypervisor VM. | **Zero Host Overhead**<br>The host Windows workstation remains 100% free for development, IDE, and ESP32 flashing. Server memory is fully dedicated to SILENTRA. |
| **Host Storage Impact**| Allocates expanding VHDX (`ext4.vhdx`) on primary drive C:. | Allocates fixed or dynamic `.vdi` / `.vhdx` image (20-40 GB). | Zero impact on workstation disk space; uses server NVMe/SSD. |
| **Networking Architecture**| **Complex (NAT Switch)**<br>WSL2 runs behind an internal Hyper-V virtual NAT switch (`172.x.x.x`). Physical ESP32 devices on physical Wi-Fi/Ethernet cannot directly reach WSL2 ports without Windows port-proxy rules (`netsh interface portproxy`) and Windows Firewall inbound rules. | **Clean with Bridged Adapter**<br>Configuring the VM with a Bridged Network Adapter assigns it a dedicated IP on the same physical LAN subnet as the library routers and ESP32 nodes. | **Optimal & Transparent**<br>The server sits directly on the physical LAN / IoT VLAN with a static IP. ESP32 devices connect directly via standard MQTTS port 8883 without NAT workarounds. |
| **Storage Persistence**| Docker volumes live inside WSL2 VHDX. Accessing volumes from Windows Explorer crosses 9P protocol bridge with slower I/O. | Standard ext4 filesystem inside VM; easily snapshot-able via hypervisor. | Standard Linux ext4/XFS filesystem with native automated backup tooling (`cron`, `pg_dump`, `rsync`, S3 backup daemons). |
| **TLS & Port Exposure**| Port 80/443 mapping on Windows can conflict with Windows HTTP.sys (IIS / World Wide Web Publishing Service). | Complete freedom over ports 80/443/8883 inside the isolated VM. | Native port binding for ports 80, 443, and 8883. Native Let's Encrypt / Certbot integration. |
| **Operational Stability**| **Moderate**<br>Windows desktop updates trigger forced restarts. Desktop sleep/hibernation suspends containers and breaks MQTT keepalives and active WebSockets. | **Moderate**<br>Suspends when host laptop sleeps unless running on an always-on desktop machine. | **Highest (Production-Grade)**<br>Continuous 24/7 uptime. Systemd `docker.service` auto-starts containers on server boot. Immune to desktop sleep. |
| **Physical ESP32 Suitability**| **Challenging**<br>USB serial debugging requires `usbipd-win` to bridge COM ports into WSL2. Network routing requires portproxy. | **Good**<br>USB passthrough is supported in VirtualBox/VMware. Bridged network allows direct MQTT communication. | **Ideal**<br>Workstation connects to ESP32 via native USB COM port for firmware flashing and serial monitoring, while ESP32 connects over Wi-Fi to the Linux Server's IP! |

---

## 3. Detailed Option Breakdown

### Option A: Docker Desktop on Windows 11 with WSL2
- **Pros**:
  - Keeps all files and tooling on a single physical machine.
  - GUI dashboard for inspecting containers and logs.
- **Cons**:
  - Requires elevated Administrator privileges to install and configure.
  - Commercial licensing restrictions for Docker Desktop in large enterprise organizations.
  - WSL2 internal NAT complicates direct incoming MQTT connections from physical ESP32 microcontrollers.
  - High memory footprint on a desktop workstation running multiple developer applications.

### Option B: Ubuntu Virtual Machine (Hyper-V / VirtualBox)
- **Pros**:
  - Completely isolated from Windows host configuration; uses standard Linux Docker Engine.
  - Bridged network adapter assigns a real LAN IP, simplifying ESP32 communication.
  - Hypervisor snapshots allow instant rollback before applying configuration changes.
- **Cons**:
  - Requires hypervisor installation and ISO setup.
  - Static memory reservation reduces host workstation available RAM.
  - Machine sleep/hibernation pauses the virtual machine.

### Option C: Dedicated Linux Deployment Server (Recommended for Real-World Operation)
- **Pros**:
  - **True Production Topology**: Matches the exact target deployment environment specified in `docs/phase5-6-deployment-architecture.md`.
  - **Zero Host Impact**: Zero additional RAM, CPU, or storage consumed on the developer workstation.
  - **Continuous 24/7 Uptime**: Essential for an environmental library monitoring system that must continuously log noise exceedances and occupancy.
  - **Optimal ESP32 Workflow**: The developer flashes ESP32 devices via USB on Windows using Arduino/ESP-IDF, and the ESP32 connects over local Wi-Fi to the Linux server's broker IP.
  - **Standard Backup & Monitoring**: Native Linux cron jobs execute `pg_dump` and volume backups without desktop OS interference.
- **Cons**:
  - Requires access to a secondary machine or a cloud virtual machine (e.g. AWS EC2, GCP Compute Engine, local Raspberry Pi 4/5, or Intel NUC).

---

## 4. Architectural Recommendation for Engineering Review

1. **For Phase 6.1 Pilot / Staging Validation**:
   - If an on-premise Linux server, Intel NUC, or Cloud VM (Ubuntu 22.04 LTS / 24.04 LTS) is available, **Option C is strongly recommended**. It provides 100% adherence to production network architecture and avoids Windows NAT issues for physical ESP32 connectivity.
   - If deployment must remain strictly on this local Windows 11 machine, **Option A (Docker Desktop + WSL2)** is the viable local alternative, requiring Administrator authorization to enable WSL2.
2. **Next Steps**:
   Awaiting user / engineering decision on whether to proceed with Option A (Local Windows WSL2 setup) or Option C (Linux Deployment Server).
